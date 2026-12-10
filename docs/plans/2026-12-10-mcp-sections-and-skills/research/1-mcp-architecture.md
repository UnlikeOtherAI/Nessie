# Nessie MCP server: end-to-end map

> Raw research input, written by a Sonnet subagent on 2026-12-10 for the MCP refactor design. Not verified line by line; treat claims as leads.

All paths are relative to `api/src/` unless noted. Findings come from reading code and docs only. `node_modules` is not installed here, so I did not run the server or measure real payload sizes.

## 1. Connect to call

**Endpoint.** `POST /mcp` and `POST /mcp/teams/:teamId` are registered in `routes/mcp-endpoint.ts:137,152`.
- GET and DELETE return 405 because the server is stateless (`mcp-endpoint.ts:138-150`).
- The body limit is `MCP_REQUEST_MAX_BYTES` (`:85-86`).
- A fresh `McpServer` and transport are built per request and closed in `finally` (`:308,363,380-388`).
- Each request therefore rebuilds all section and tool definitions via `nessieMcpToolSections(...)` (`mcp/server.ts:149`).

**Pairing and auth.**
- Device grant (RFC 8628): `routes/mcp-agent-auth.ts:84-135`.
- OAuth 2.1 with PKCE at `/mcp/oauth/{register,token,revoke,authorize}`: `routes/mcp-agent-oauth.ts:79-231`.
- Consent screens: `routes/mcp-agent-consent.ts`.
- Credentials carry the `nag1_` prefix. A grant lasts up to 90 days (`services/mcp-agent/agent-credential.ts:44-45`). OAuth access tokens last 1 hour and rotate with a refresh token (`:66`).

**Discovery before connecting.**
- `/.well-known/ai-catalog.json` and `/mcp/server-card` come from `routes/mcp-discovery.ts:60-85`.
- The server card does not list tools (`mcp-discovery.ts:12-20`).

**Handshake.** `initialize` returns `serverInfo` (`mcp/server-identity.ts:10-20`) and the instructions string (section 5).

**`tools/list` returns 7 tools.**
- The default list handler is replaced at `server.ts:268-275`. It returns only the `listed` meta tools, each with title, description, annotations and input schema.
- Capabilities are `{tools:{listChanged:false}}` (`server.ts:269`).

**What each meta tool returns** (`server.ts`). Sizes are my estimates and are UNCONFIRMED, because I could not run the server. All responses are `JSON.stringify(payload, null, 2)` in one text block (`:24-28`), so whitespace inflates them.

| Tool | Returns | Rough size |
|---|---|---|
| `nessie_team_list` (`:193`, `connection-teams.ts:68-78`) | `{teams:[{home,id,name}]}` | Tiny |
| `nessie_team_target` (`:179-191`) | `{path, endpoint, runnerArguments, instructions}` | Tiny |
| `nessie_tool_section_list` (`:194-201`) | Every section as `{id,title,summary,tools:[{name,title}]}`. No filtering by scope or team access. | About 497 literal tool names are in `mcp/tools`, and the owner counts about 573. At 4 pretty-printed lines per tool, probably 40–70 KB. |
| `nessie_tool_section_get` (`:202-228`) | Per tool: `{name,title,effect,description,inputSchema[,outputSchema]}`. Takes either `section` or `tools[]`, never both. | A whole section such as Clients · People and CRM can run to hundreds of KB. A named-tools list is small. |
| `nessie_tool_run_read/write/delete` (`:230-266`) | The target tool's result, as JSON text, with `structuredContent` only if the tool declares `outputSchema`. | Depends on the tool. Only 4 `outputSchema` uses exist in `tools/`. |

The `section_get` schemas come from `inputJsonSchema` (`:50-55`).

**Call path.** A client calls `section_list`, then `section_get`, then a runner with `{name, arguments, teamId?}`. Section tools are also registered with the SDK (`:157-163`). A script can `tools/call` one by name, but they are absent from `tools/list`.

## 2. Definitions: one registry for tools, with several separate declaration sites

- **`McpToolDefinition`** (`mcp/tool-context.ts:211-232`) carries name, title, description, effect, optional `effectForInput`, `inputSchema` (raw Zod shape), optional `outputSchema` and `run`.
- **`nessieMcpToolSections()`** (`mcp/tool-sections.ts:85-275`) is the section registry. It hard-codes 17 sections with `id`, `access`, `title`, `summary` and tool factory spreads.
  - Tables are conditional (`:118-125`). The section ids are asserted in `api/test/mcp-tool-sections.test.ts:11-15`.
  - A tool belongs to a section only through this file. The same test requires each exported tool to be in exactly one section.
- **Meta tools** (the 7 listed ones) are declared inline in `server.ts:179-266`, apart from the section tools.
- **Server-wide copy:**
  - The instructions string is in `server.ts:131-145`.
  - The identity and description are in `server-identity.ts`.
  - The `runnerDescriptions` copy is in `server.ts:43-48`.
  - The docs repeat the section list in `docs/standards/paired-agents.md:784-807` and `docs/connecting-mcp-clients.md:127-145`.
- **Scopes are not in the definition.** Each tool calls `requireScope(context.scopes, 'x')` inside `run` (`mcp/tools/boards.ts:~254`; about 230 occurrences in 64 files). The `AgentAccessScope` enum is in `api/prisma/schema.prisma:14584-14632`.
  - The section `access` field is a different thing: a navigation section such as `projects`, `admin`, `comms`, `finance` or `dev`, or `null` (`packages/schemas/src/navigation-preferences.ts:3-9`).

## 3. Dispatch and errors

**Runner** (`server.ts:239-265`):
1. Looks the name up in `sectionTools`, else returns `MCP_TOOL_NOT_FOUND` (`:98-102`).
2. Rejects a wrong runner with `MCP_TOOL_EFFECT_MISMATCH`, which names the correct runner (`:244-249,263`).
3. Resolves team arguments: it rejects conflicts (`TEAM_TARGET_CONFLICT`, `:252-254`), then merges the runner-level `teamId`.
4. Validates with the registered Zod schema (`:256-260`). A failure is thrown as `McpError(InvalidParams)`, a protocol error rather than a structured `isError` result.
5. Applies `effectForInput` for mixed-effect tools (`:262`). Only `task-checklists.ts:30` uses it.
6. Calls `runTool` (`:57-96`).

**`runTool`:**
- Requires `teamId` where `requireTeamId` is set (`TEAM_REQUIRED`, `:62`).
- Selects the team with `selectConnectionTeam` (`connection-teams.ts:46-66`).
- Calls `connection.contextIn(team, section)`, which re-admits the team and then the section.
- Runs `tool.run`.
- Maps errors:
  - `McpScopeError` → `{error, scope}` (`:85-87`).
  - `UoaRosterIdentityError` → `UOA_SESSION_REQUIRED`.
  - Anything else → a generic message, with the real error logged server-side (`:92-94`).

**Admission** (`mcp-endpoint.ts:312-340`):
- All-teams credentials go through `admitStandingTeam`.
- Single-team credentials go through `admitAgentTeam`.
- Then `canUseTeamSection` runs, which gives `TEAM_SECTION_DENIED` (`:314-316`).
- Credential liveness (revoked, expired, tokenVersion, membership) is re-read on every call in `verifyAgentAccessCredential` (`agent-credential.ts:227-340`).

**Error shapes.** Errors are `{code?, error, ...}` with `isError: true` whenever `error` is set (`server.ts:27`). Tool-level errors vary: `{error:'...'}` with no code, `{error, retryable}`, `{code:'VALIDATION_ERROR',...}`, `INVALID_CURSOR`, `FILE_TOO_LARGE`. There is no single error taxonomy.

**Annotations.** `toolAnnotations` (`server.ts:31-34`) sets `readOnlyHint` or `destructiveHint`.
- A test requires every `_list/_get/_read/_export` tool to be `read` (`api/test/mcp-oauth-rules.test.ts`, per `paired-agents.md:826-830`).
- `section_get` reports the raw `effect` (`:223`). `registerTool` marks `effectForInput` tools as destructive (`:108`), so the two can disagree.

## 4. Pagination and output limits

**Nothing is global.** `runTool` has no response size cap. The only bounded path is `boundedCodingSessionToolResult` for `returnsMcpResult` tools (`:75`).

**Pagination is per tool and ad hoc.**
- A cursor appears in 17 of the tool files: Clients conversations, contacts, newsletter recipients, saved replies, signup entries, CRM, Channels · Inbox and the board comment list.
- Text and Office file reads use `offset`/`limit` (`clients-received-attachments.ts:25-27`, `document-files.ts:125-126`).
- A few tools return `truncated` booleans (`agent-settings.ts:63`, `agent-access.ts:80`, `agents.ts:145`).
- Hard caps exist in places, for example `EXPORT_MAX_CHARS = 400_000` in `agent-templates.ts:30`.

**The `nessie_board_get` problem** (`mcp/tools/boards.ts:249-271`):
- It calls `listBoardTasksForUser(..., {limit: BOARD_TASK_LIMIT})`. `BOARD_TASK_LIMIT` is 500 (`packages/schemas/src/boards.ts:162`).
- The inputs are only `projectId` and `boardId`.
- The result is the full `board`, `types`, every task object with `origin`, `epics` and `truncated`.
- There is no field projection, no column or status filter, no cursor, and no summary mode. A 374-task board becoming 1.2 MB is the expected result.
- The same pattern probably applies elsewhere, but I did not check each tool. Candidates are `nessie_task_get`, agent and template exports, and CRM and contact lists.

**Input limit.** The request body can be about 14 MB or more (`mcp-endpoint.ts:85-86`).

## 5. Instructions at handshake

`server.ts:131-145`, ten joined lines:
- What Nessie is.
- `nessie_tool_section_list` is the way to find a tool, with a Clients sub-section list.
- Mail covers Gmail, Microsoft 365 and IMAP.
- How to use `section_get` and the three runners.
- How to use `team_list` and `team_target`. The line "pass `teamId` on every runner call" is added only on a multi-team connection (`:140`).
- Scopes: `clients_send` for messaging, spending and calls.
- Person-only steps: consent, secrets, payment, approvals, public links, publishing, hiring.
- Finance steps the person does.

The instructions say nothing about ontology, relationships between sections, workflows, pagination or size.

## 6. Plug-in points for skills

**Resources and prompts: not used.**
- `grep` finds no `registerResource` or `registerPrompt`, and no list handlers for them.
- Capabilities declared are `tools` only (`server.ts:269`).
- The SDK would add the resources capability automatically when `registerResource` is called. UNCONFIRMED against the pinned SDK version.

**Options**, from least to most invasive:
1. **New meta tools** `nessie_skill_list` and `nessie_skill_get`, via `listTool(...)` (`server.ts:166-170`).
   - This works for every client today, including ChatGPT-style clients that use only tools. Both are `effect: 'read'` and need no scope.
   - The cost is a lengthened `tools/list` (7 to 9), and the fact that `docs/.../paired-agents.md:786` says "seven tools".
2. **Extend `nessie_tool_section_list`.** Add a `skill` or `guide` field per section, plus an `overview` summary. This is the cheapest option. Today `summary` is one sentence (`tool-sections.ts:93,108,…`), so a longer text would inflate every `section_list` response.
3. **Extend `nessie_tool_section_get`.** Add an optional `skill: true` or a `guide` field. This keeps the one entry point and has no new tool, but it mixes schema and guidance and does not pair with the "named tools" form.
4. **MCP resources** (`nessie://skills/<section>`) and **prompts**. These are the idiomatic fit, but client support for resources and prompts is uneven, so skills should not live only there.
5. **The instructions string.** Good for 1–2 lines pointing to the skills tool. It is sent on every connect, so it must stay short.

**Where the data should live.** `ToolSection` (`tool-sections.ts:76-82`) is the natural home. Add `skills?: {id,title,summary,body}[]`, so section, tools and skills are declared together. Then `section_list` shows skill titles and `skill_get` returns bodies. `mcp-tool-sections.test.ts` would extend to check that every section has skills. Section-level `access` and scope filtering should apply to the skills list as well.

## 7. Existing pain points

- **No section or tool filtering by what the caller can do.** `section_list` shows all 17 sections, and `section_get` shows every tool regardless of granted scopes or `access`. The scope is learned only from the refusal, because it is not in the metadata (`McpToolDefinition` has no `scope` field). `McpScopeError` does name the scope (`scopes.ts:15-23`).
- **Large discovery payloads.** `section_list` always returns every tool. Pretty-printed JSON adds whitespace. `section_get` by section returns every schema with no pagination.
- **Description style.**
  - The text is "what" plus cross-links ("use X with Y"), such as `clients-send.ts:60-70`.
  - A grep for "when to use" style wording finds nothing.
  - Sections do not explain the entities or how a ticket, board, project, document, space or CRM record relate. Only the individual tools cross-reference each other.
- **Meta-level duplication.**
  - The section list is repeated in `paired-agents.md:784-807` (15 sections, missing Channels · Inbox and Team).
  - It is also repeated in `connecting-mcp-clients.md`, in the instructions string and in the server-card description.
  - The docs say "seven tools" in two places.
- **Hidden second registration.** Every section tool is also registered as an SDK tool, directly callable but hidden from `tools/list` (`server.ts:157-163`). This is the "scripts" path in the docs. It doubles registration cost, which is paid per request.
- **Per-request rebuild.** `buildNessieMcpServer` constructs about 570 Zod schemas on every POST (`server.ts:149-163`). Cost is UNCONFIRMED.
- **Inconsistent error forms.** Runner validation failures throw `McpError(InvalidParams)` (`:257-259`), while the direct SDK path returns an `isError` result. Tool errors have no common code field.
- **Constants repeated in tool files.** `MARKDOWN_NOTE` and `PROJECT_NOT_REACHABLE` are duplicated across tools (`boards.ts:57-76`). `EMAIL_SEND_MEDIA_GUIDANCE` is an example of guidance appended to descriptions, which inflates `section_get`.
- **Section assignment is manual.** The one-section-per-tool test (`mcp-tool-sections.test.ts`) catches omissions.

## Constraints a refactor must keep

1. **The credential is never an identity.** Every tool runs as the granting human via the same service functions the HTTP routes use (`tool-context.ts:24-34`, `paired-agents.md:67-76`). A new discovery or skill tool must not read data, only static or derived metadata.
2. **Per-call liveness and team admission.** `verifyAgentAccessCredential` and `contextIn` re-prove credential, membership and UOA authority on every call. Listing or discovery must not cache or skip them (`paired-agents.md:77-91`).
3. **Scopes only narrow.** Each tool's `requireScope` is the gate. The test `mcp-tool-scopes.test.ts:39-60` calls every tool with no scopes and expects `McpScopeError`. Any registry change must keep that test passing, and `clients_send` stays separate for messaging, newsletters, spending and calls.
4. **Effects.** Read, write and delete drive the runner split, `readOnlyHint` and `destructiveHint`. ChatGPT asks to confirm any tool that is not read-only (`paired-agents.md:826-830`). Wrong-runner refusals (`MCP_TOOL_EFFECT_MISMATCH`) must stay. `effectForInput` tools need the validated-input check (`server.ts:262`).
5. **Team boundary.** Teams are wholly independent. `teamId` is required on multi-team connections, never defaulted (`connection-teams.ts:7-15,60-65`), and pathTeamId plus the runner conflict check stay (`server.ts:252-255`). The section gate `canUseTeamSection` stays.
6. **Approvals and person-only steps.** Publishing opens an approval pinned to the credential's person (`document-publish.ts`, `paired-agents.md:92-114`; "there is deliberately no `documents_publish` scope"). The person alone approves consent, enters secrets, pays, and records Finance entries, so skills must say that and never imply an agent can do them.
7. **Error hygiene.** Unexpected errors are logged and returned as a generic message, because an upstream string can carry another tenant's data (`server.ts:68-70,92-94`, `mcp-endpoint.ts:59-62`).
8. **Stateless transport.** There is no session or server stream (`mcp-endpoint.ts:46-50`). Skill delivery cannot depend on per-session state. Client support for resources and prompts is uneven, so a tools-based path is needed.
9. **Titles and annotations.** Every tool needs a unique short capitalised `title`, which is tested (`mcp-oauth-rules.test.ts:159-167`). Claude's directory requires it, so new meta tools must follow it.
10. **Compatibility.** Stable tool names, the one-section-per-tool test and the 405 on GET and DELETE all stay. Bump `NESSIE_MCP_SERVER.version` and the MCP Registry entry when the tool surface changes (`server-identity.ts:1-9`). Update the docs wording ("seven tools") and `docs/standards/paired-agents.md`.
11. **Discovery documents.** The server card must not contradict `initialize` (`mcp-discovery.ts`, `server-identity.ts:1-9`).

**UNCONFIRMED:**
- Real payload sizes, because I did not run the server.
- Per-request rebuild cost.
- Whether the SDK auto-declares resources and prompts capabilities when registered.
- Which other tools besides `nessie_board_get` return very large payloads.
- Exact per-section tool counts. The owner's 573 does not match my 497 literal `name:` matches, probably because some tool names are generated rather than written as literals.
