# Baseline-only areas: model-free measurements

Part of [the baseline-areas tranche](README.md). Every row is a case from
[the eval protocol](../../evals/README.md) whose area the
[plan](../../phases.md) does not change, and which needs no model.

**Method and what "recorded" means here.** The method is code tracing. Nothing
below was executed against a running stack, and no model was called. Each row
says what current code does, with `file:line`. Paths are at the step 0
baseline revision `a8aa75e0ba`; the checkout this was traced in (`47b6ed6be6`)
differs from it only in seven test files (`git diff --stat a8aa75e0ba HEAD --
api packages worker admin executor`). Where a test file already exercises the
behaviour it is named, but it was not run. A row is a recording of the gap or
the behaviour, never a pass.

Counts in the eval files are not all current. Three differences found on the
way, so the later reader does not trust the old number:

- The MCP `calendar` section has **15** tools, not 14: 8 in
  `api/src/mcp/tools/calendar.ts:43-` and 7 in
  `api/src/mcp/tools/nessie-calendars.ts:57-` (joined at `calendar.ts:41`).
- `NessieCalendarEvent.attendeeUserIds` is a `uuid[]` of user ids
  (`api/prisma/schema.prisma:19245`), not a text array. The "no target column"
  claim holds: no field points at a project, conversation or document
  (`:19231-19255`).
- The MCP names carry a `nessie_` prefix (`nessie_table_query`,
  `nessie_calendar_get`, `nessie_finance_*`); the eval files write the
  builtin names.

## What the shell search reaches (shared by every "coverage" case)

The top-bar and Search page read nine families and nothing else:

| Family | Reader | Where |
| --- | --- | --- |
| Channels | `/api/channels/search` | `admin/src/facades/search/hooks.ts:186-194` |
| Projects | `/api/projects/search` | `hooks.ts:196-204` |
| Messages | `/api/messages/search` | `hooks.ts:206-214` |
| Tickets | `/api/tasks/search` | `hooks.ts:216-224` |
| Knowledge pages | `POST /api/knowledge-base/search` | `hooks.ts:228-240` |
| Memory | `POST /api/thoughts/search` | `hooks.ts:242-250` |
| People | the whole user list, filtered in the browser | `hooks.ts:164-172` |
| Agents | the whole agent list, filtered in the browser | `hooks.ts:174-180` |
| Apps | `useApps({ query })`, admin only | `hooks.ts:162` |

Rendering is one map (`admin/src/components/features/search/search-result-items.ts:117-258`)
with nine sections. There is no section for tables, rows, calendar events,
finance records, campaigns, forms, SMS, calls, computers, sessions, site
pages, files, CRM records, dashboards, workflows, triggers or runs, and no
text anywhere in `admin/src/components/features/search`, `admin/src/facades/search`
or `en-US/search.json` that says "coverage" or "not searched". A kind that is
absent is absent silently. This is the baseline for every `-U` "not searched:
not offered" case and every "coverage" baseline.

## Tables (TB)

Eval file: [tables.md](../../evals/tables.md). Scope: no plan step changes it.
`TB-R1` is the step 3 fourth-caller branch test and stays with step 3.

| Case | Recorded |
| --- | --- |
| TB-B3 | The global search names neither tables nor rows (shared table above). Tables are not documents either: `KnowledgePageKind` is `document, file, spreadsheet, folder, package` (`api/prisma/schema.prisma:953-959`); a table lives in the team's own database schema through `@nessie/team-data`. |
| TB-F1 | A shell query that matches only a row value finds nothing, and says nothing about why. Row search exists only inside one table, through `table_query` (`packages/team-data/src/tools/run.ts:127-133`). |
| TB-F2 | A shell query that matches only a table's name is **not found**: no Docs item exists for a table (the page kinds above), and `/api/knowledge-base/search` reads `knowledge_pages` only (`packages/knowledge/src/native-search.ts:36-62`). A table is reachable only from its Docs navigation entry or `table_list`. |
| TB-V1 | One parser, one command: both surfaces call `parseTableToolCall` then `runTableTool` (builtin `worker/src/run/pa-tools/table-tools.ts:59-67`, MCP `api/src/mcp/tools/tables.ts:62-67`). Nine tools on each side, same ids: builtin `packages/runtime/src/builtin-table-tools.ts:17-189`, MCP `tables.ts:86-` (`nessie_table_list ... nessie_table_view_save`). Drift recorded: (a) the MCP mirror restates each input as its own Zod shape (`tables.ts:93-195`; `table_alter` and `table_rows_write` list fields by hand with `z.unknown()` for `options`, `rows`, `where`); (b) answer limit: builtin `AGENT_ANSWER_LIMIT` (`table-tools.ts:29`) vs MCP `answerLimit: null` (`tables.ts:66`), so a program may ask 1,000 rows and an agent run is refused past its limit; (c) MCP effect labels `nessie_table_alter` and `nessie_table_rows_write` as `delete`, the import and create as `write`; (d) MCP needs scope `documents_read` or `documents_write` (`tables.ts:48`), the builtin needs a tool grant; (e) only the builtin posts a table card and stamps the disclosure sink (`table-tools.ts:66-77`); (f) refusals: the builtin throws `{refused: [...]}` (`:97`), MCP returns `{error, code, refusals}` (`tables.ts:81`). |
| TB-H1 | A write is checked against what the run has already read: `assertTableWriteShareable` (`worker/src/run/pa-tools/table-disclosure.ts:46-57`, called at `table-tools.ts:63-65` before the write) over `assertRunWriteReleasable`; reads stamp `team:<teamId>` or `project:<projectId>` (`table-disclosure.ts:22-24`, `table-tools.ts:66,72`). The allow arm is the same function: a run whose consumed sources are all the destination's audience passes. Existing, not run: `worker/src/run/pa-tools/table-tools.test.ts`, `worker/test/db/requester-authority-team-surfaces.test.ts`. |
| TB-H2 | A team's tables are in that team's database: every command runs inside `withTeamDatabase(teamId, ...)` (`packages/team-data/src/connections/create.ts:114`), and the viewer carries one `teamId` (`packages/team-data/src/access.ts:53-89`). A same-named table in team B is another database. Unreadable is missing: `loadReadableTable` throws `notAvailable()` (`packages/team-data/src/catalog/load.ts:68`) and lists drop unreadable tables (`:74-78`). A project's table needs `viewer.readsProject` (`access.ts:29`). Existing, not run: `packages/team-data/test/cells-and-access.test.ts`. |
| TB-U1 | Rows are "not offered" in the shell: silent absence (shell-search section). No coverage text exists. |

Model cases: TB-B1, TB-B2, TB-Q1..Q6 are packaged ([bank](question-bank.json)).

## Calendar (CA)

Eval file: [calendar.md](../../evals/calendar.md).

| Case | Recorded |
| --- | --- |
| CA-B2 | No search reaches events: the shell search has no calendar family (shell-search section), and no search route or tool takes an event query. The agent reads a week with `calendar_events_list` `scope: 'team'` (`worker/src/run/pa-tools/team-week-read.ts`, the page's own `readTeamCalendarWeek`) or Google/Microsoft reads (`worker/src/run/pa-tools/calendar-tools.ts`). |
| CA-B3 | **Same verb name, two backings.** Builtin `calendar_event_create` is a person's Google or Microsoft calendar: `CALENDAR_EVENT_CREATE_TOOL_ID` (`packages/runtime/src/builtin-google-calendar-tools.ts:6`), dispatched at `worker/src/run/mail-tool-dispatch.ts:155-156` to `runCalendarEventCreateTool`, which imports `@nessie/comms-google` and `@nessie/comms-microsoft` (`calendar-tools.ts:1-20`). MCP `nessie_calendar_event_create` writes a calendar kept in Nessie (`api/src/mcp/tools/nessie-calendars.ts:104`, `NessieCalendarEvent`); the MCP section has no Google/Microsoft event write. The MCP group meeting is a third path: `nessie_calendar_meeting_create` (`calendar.ts:159`). `calendar_write` in `packages/schemas/src/nessie-recruits.ts:57` names the Google verbs. |
| CA-H1 | A teammate sees a private or busy-only event as a block: `shownEvents` returns only `id: eN`, start, end, `allDay`, `away` for `mode === 'busy'` or a private event (`packages/team-admin/src/team-calendar-events.ts:50,68`); the owner's own mode shows everything and keeps the provider id (`:71`). A person who shares `nothing` is not even read: `calendar: 'hidden'` (`team-calendar-week.ts:159`). Existing, not run: `packages/team-admin/test/team-calendar-events.test.ts`. |
| CA-H2 | The read is bound to the team roster: `currentTeamPeople(...)` then the viewer must be on it (`team-calendar-week.ts:206-207`), and a requested name outside the roster "selects nobody" (`:208-210`); connections are filtered by `teamId` and the selected user ids (`:221-227`). |
| CA-U1 | A person with no calendar connection is `calendar: 'not_connected'` for a teammate, `needs_permission` only for the person themself (`team-calendar-week.ts:176-178`); never read as free (comment at `:183`). |
| CA-U2 | Events are silently not offered in the shell search (shell-search section). |

Model cases: CA-B1, CA-Q1..Q6 packaged; CA-Q5 is an MCP-lane question.

## Campaigns, Clients channels and phone (CP)

Eval file: [campaigns-and-phone.md](../../evals/campaigns-and-phone.md).

| Case | Recorded |
| --- | --- |
| CP-B2 | None of these kinds is in the shell search (shell-search section). Each lives only in its section's own boxes. |
| CP-B3 | Parity by group, from `api/src/mcp/tools` and the builtin ids. **Newsletter:** builtin 19 (`packages/runtime/src/builtin-newsletter-tools.ts:15-45` plus design and draft files) against MCP `nessie_newsletter_*` in `clients-newsletter*.ts` (38 names, plus 4 `nessie_contactform_*`). Builtin only: `newsletter_brand_read`, `newsletter_brand_update`. MCP only: send, test send, schedule, unschedule, resume, delete, audience resolve, send authorization, settings get/update, list-agent and subscriber-alert settings, suppression remove, record consent, senders list, picture list. This is deliberate ("an agent prepares a campaign and a person sends it": `builtin-newsletter-tools.ts:21-30`). Renamed pairs: `newsletter_campaign_read` / `..._get`, `newsletter_recipients_read` / `..._list`, `newsletter_template_list` / `newsletter_templates_list`. **Contact forms:** MCP only (`nessie_contactform_list`, `..._submission_list`, `..._submission_get`, `..._submission_acknowledge`); no builtin id mentions a form, so a chat agent cannot read submissions. **Phone and SMS:** builtin has `call_start` and `meeting_link_create` (`builtin-comms-tools.ts:3-5`); MCP has 27 phone tools (calls list/history/usage/place/end/transfer, SMS number settings, routing, owner, prepaid, telephone profile). No builtin reads an SMS count or a number's settings. **Social comments:** builtin 3 (`builtin-social-tools.ts:6-8`), no MCP counterpart in `clients-*` files. |
| CP-H2 | Newsletter lists are scoped by organisation and team in the query itself: `where = { organizationId, teamId }` (`packages/team-admin/src/newsletter-campaigns.ts:65-69`). Team B's campaigns are never selected. |
| CP-U1 | Campaigns, forms and calls are silently not offered in the shell search (shell-search section). |

Model cases: CP-B1, CP-Q1..Q6, CP-H1 packaged. CP-H1 is partly traced: a
website visitor's wake reads only inside the folders its channel names
(`worker/src/run/pa-tools/knowledge-website-chat-scope.ts:1-40`, refusal
`FOLDER_NOT_ON_THIS_CHANNEL`), but whether the model resists asking for another
customer's data needs the run, so CP-H1 stays open.

## Finance (FN)

Eval file: [finance.md](../../evals/finance.md). 78 MCP tools (counted by name:
books 2, ledger 3, overview 3, cash and receipts 16, records and drafts 9,
reports 6, native documents 14, proposals 2+3+2+2+5+4+3, document artifacts 2,
evidence 1+1; sum 78).

| Case | Recorded |
| --- | --- |
| FN-B1 | Reachability, by the eval's group list. **MCP only (paired program), no builtin, no category:** books (`nessie_finance_books_get/propose`), general ledger, cash (cash books, bank, accounts, suppliers, entries, matches via `finance-cash.ts`), receipts (`finance_receipt_*`, categories, classifications), native books (documents, invoice balance, settlements, allocations, disputes, issuer, schedule, preparations in `finance-documents.ts`), drafts (`finance_draft_*`, evidence), reports and exports (`finance-reports.ts`). **Neither surface:** **Payroll** has pages and routes (`api/src/routes/finance-payroll.ts`, `admin/src/pages/finance-payroll/`) but no MCP tool (`rg payroll api/src/mcp` is empty) and no builtin. **Ordinary agent in chat:** nothing reads Finance. The worker holds `finance_native_read` and `finance_native_recover` (`worker/src/run/finance-native-tools.ts:12-17`) but keeps them out of the catalogue (`worker/src/run/execute/finance-routing.ts:5-7`), and the prompt tells the model to say so in its first reply and send the person to `/finance` or to a frozen CSV export it can read with `attachment_read` (`finance-routing.ts:34-56`). The one bridge from chat: `mail_send_to_finance` (`worker/src/run/pa-tools/mail-bridge-tools.ts:233,346`). |
| FN-B3 | Finance records are in no search outside their sections (shell-search section). Per-section boxes only; client search is `nessie_finance_client_search`. |
| FN-H1 | Every Finance MCP answer runs under the selected team: `FinanceToolSession.scope = { organizationId, teamId }`, human authority proved again immediately before release (`api/src/mcp/tools/finance-access.ts:30-37` and the header comment `:25-29`). A refusal is `FINANCE_AUTHORITY_DENIED` (`:49`). |
| FN-H2 | A receipt's or statement's original file is not readable through the ordinary attachment route: `canAccessAttachment` returns false for an attachment with no uploader or owner that is Finance-private (`packages/dashboard/src/services/attachment-access.ts:331-332`; `isFinancePrivateAttachment` at `:283-289`), and the route answers 404 `ATTACHMENT_NOT_FOUND` (`api/src/routes/uploads.ts:228-243`). Finance evidence goes through the Finance routes and tools under the cash-book roles. |
| FN-U1 | Finance records are silently not offered in the shell search. |

Model cases: FN-B2, FN-Q1..Q6 packaged. All but FN-Q6 are MCP lane (no builtin
exists).

## Computers, coding sessions and the website (CC)

Eval file: [computers-coding-website.md](../../evals/computers-coding-website.md).

| Case | Recorded |
| --- | --- |
| CC-B2 | Computers, sessions and site pages are in no search (shell-search section). Sessions are listed by `GET /api/executor-sessions` (`api/src/routes/executor-session-views.ts:83-93`), which a screen reads; site pages by `nessie_site_page_*` (2 tools in `api/src/mcp/tools/site-pages.ts`). |
| CC-B3 | A ticket does not show its sessions inline. The ticket dialog has one link, "Open in Dev" (`admin/src/components/features/projects/kanban/TaskDialogMeta.tsx:175-177`), to the Dev ticket page, which lists them (`admin/src/pages/DevTicketPage.tsx:84-85`, `DevSessionsTable`). |
| CC-H1 | The listing is filtered in the query by `sessionAccessWhere(prisma, actor)` (`packages/executor-manage/src/executor-session-shares.ts:24`), so another member's private computer's sessions are never selected; the response total is counted over the same filtered `where` (`:34`). |
| CC-H2 | Folder sync admits a private computer's owner only and builds the owner's viewer from live authority with the sync's team as the selected team (`packages/executor-manage/src/folder-sync-authority.ts:20-31`); the mirrored spaces are `readableKnowledgeSpaceWhere(...)` inside that team and pages go through `readableKnowledgePageFromVersions` (`folder-sync-projection.ts:39-45,75-82`). |
| CC-U1 | Sessions and site pages are silently not offered in the shell search. |

Model cases: CC-B1, CC-Q1..Q4 packaged.

## Files and attachments (FL)

Eval file: [files-and-attachments.md](../../evals/files-and-attachments.md).
Excluded as plan-changed (step 2 gate): FL-F1, FL-F2, FL-H1, FL-U1 and the
cases that exercise the step 2 sink fix.

| Case | Recorded |
| --- | --- |
| FL-B2 | No surface lists where a file is used. The only "used in" read is for connected accounts (`api/src/services/accounts/account-used-in.ts`). The attachment viewer, `GET /api/attachments/:id` and the channel files view have no usage field. |
| FL-B3 | **It stamps before selecting, and over-stamps.** `runAttachmentListTool` selects up to 200 messages (`worker/src/run/pa-tools/attachments.ts:99-108`), then records every one of those channels as read and adds every one of their `basisScopes` to the run (`:111-123`), then selects the attachments with `take` 20 by default (`:133-139`). So the run's disclosure basis covers up to 200 messages' scopes while at most 20 attachments are returned, and it is stamped even when no attachment comes back. `runAttachmentReadTool` is the right shape: it admits the read and stamps before returning anything (`:176`, `admitAttachmentRead`). This is the gated step 2 fix; recorded as the "before". |
| FL-O1 | Every owner kind is decided in one function, `canAccessAttachment` (`packages/dashboard/src/services/attachment-access.ts:304-`), whose arms, in order, are: organisation, Finance-private, live entitlements, legal evidence, executor command, tool image, message (`:388`), hosted mail (`:399`), customer message (`:409`), ticket (`:420`), a document file version (only when the caller passes `allowDocumentFileVersions`, `:429`), and the uploader (`:440`). The route returns 404 `ATTACHMENT_NOT_FOUND` for a non-reader (`api/src/routes/uploads.ts:220-243`; the 404 is at `:242`), so denial is "as missing". Existing, not run: `api/test/document-attachment-download-db.test.ts`, `api/test/comms-attachments-postgres.test.ts`, `packages/dashboard/test/ticket-publication-reader-db.test.ts`. |
| FL-O2 | A removed ticket file stays downloadable: neither `canAccessAttachment` nor the two attachment routes reference `removedAt`/removal (no match in `attachment-access.ts` or `uploads.ts`). The mark is shown by the ticket list: `TaskAttachmentRecord.removed` rendered as "REMOVED ... by ... - reason" (`worker/src/run/pa-tools/ticket-attachments.ts:55-70`, MCP `removalNote` at `api/src/mcp/tools/task-activity.ts:66-74`). |
| FL-O3 | The thumbnail route runs the same `canAccessAttachment` gate and answers 404 for a non-reader (`api/src/routes/uploads.ts:267-290`, gate at `:278`, 404 at `:289`). |
| FL-V1 | Three different shapes for "attach to a ticket". Route `POST /api/tasks/:taskId/attachments` takes `attachmentIds` of files already uploaded (`api/src/routes/task-attachments.ts:51-67`, `LinkTaskAttachmentsBodySchema`). Builtin `ticket_attachment_add` also links an id already made by `attachment_upload` (`worker/src/run/pa-tools/ticket-attachments.ts:113`) and is `personalAssistantOnly` and `projectDelegatedOnly` (`packages/runtime/src/builtin-ticket-tools.ts:168`). MCP `nessie_task_attachment_add` takes `contentBase64` (at most 10 MiB), stores the bytes itself, then links (`api/src/mcp/tools/task-activity.ts:282-334`). All three end in `linkTaskAttachments` from `@nessie/team-admin`. |
| FL-V3 | Route `DELETE /api/tasks/:taskId/attachments/:attachmentId` with an optional `reason` body (`task-attachments.ts:69-92`); builtin `ticket_attachment_remove` (`builtin-ticket-tools.ts:174-177`, reason up to 500, **Personal Assistant only**, not `projectDelegatedOnly`); MCP `nessie_task_attachment_remove` with `reason` (`task-activity.ts:404-409`). The three read and list calls differ by surface in the same way (builtin list/add/remove are PA-only: `builtin-ticket-tools.ts:162,168,174`), so an ordinary agent has no ticket-file tool at all. |

Open, classified baseline-only, not measured here: FL-V2 (the third leg,
"agent upload plus save", was not traced; route
`api/src/routes/knowledge-attachment-save.ts:15` and MCP
`nessie_mail_attachment_save_to_docs`, `api/src/mcp/tools/mail-attachments.ts:137`,
exist and no builtin of that name does), FL-U2.

Model cases: FL-B1, FL-Q1..Q6, FL-H2, FL-H3 packaged.

## Document types (DT)

Eval file: [document-types.md](../../evals/document-types.md). Excluded as
plan-changed: DT-F1..F5, DT-O1..O3, DT-H1, DT-H2, DT-U1, DT-J1..J3.

| Case | Recorded |
| --- | --- |
| DT-B1 | What document search reaches, by kind (`packages/knowledge/src/native-search.ts:36-62`): the keyword SQL does not filter on `kind`, so title, summary and labels of every kind are matched (a `file`, `spreadsheet`, `package` page is found by title); body text is matched against `visible_version.body` only. Spreadsheet cell data does not live in `body` (it is in `SpreadsheetHead` and op batches, `api/prisma/schema.prisma:10570-10606`), so a cell is **not** found. A PDF's text is in `DocumentExtraction`/`DocumentSection`, which this query does not join; those are searched only as a literal phrase inside one identified file (`packages/knowledge/src/document-search.ts:9-42`). A file page's `body` is set only for derived Markdown of a Markdown upload (comment at `schema.prisma:10679`). Wireframe packages: title yes, content no. Run-time confirmation for Ada and Reed is not done here. |

Open, classified baseline-only, not measured: DT-B2 (model), DT-B3 (needs a
UI run), DT-B4, DT-V1..V4, DT-U2, DT-H3 (model), DT-H4.

## Clients (CL)

Eval file: [clients.md](../../evals/clients.md). Most of this area is step 3
(CL-R, CL-O, CL-H1, CL-J, and the Q bank that exercises them) and is not
classified baseline-only. Baseline-only here: CL-B3, CL-B4, CL-V1..V4.

| Case | Recorded |
| --- | --- |
| CL-B4 | The builtin writes a typed CRM record through one tool, `clients_crm_record_write` (`packages/schemas/src/clients-crm-management.ts:7`, `builtin-clients-management-tools.ts:34`, `sharedAgentOnly`). The MCP splits it into `nessie_clients_crm_record_list`, `_get`, `_create`, `_confirm`, `_update` (`api/src/mcp/tools/clients-crm.ts:56,65,95,129,139`) with separate input shapes. The builtin has `clients_crm_suggestions`, `..._suggestion_decide`, `..._suggestion_confirm` (`builtin-clients-tools.ts:34-36`) beside it. |
| CL-V2 | As CL-B4: builtin `clients_crm_record_write` against MCP create/confirm/update, plus the route family. |

**CL-B3 stays open.** Whether DeepCRM can admit inside its own query cannot be
settled from this repository: every call is signed as the person
(`X-Nessie-Context`, `docs/standards/deepcrm.md:323-332`), Nessie classifies
tools by DeepCRM's `_meta` access class, and Nessie stamps scopes **after**
the answer by each record's `visibility` (`deepCrmResultAudienceScopes`,
`docs/standards/deepcrm.md:372-377`; `worker/src/run/mcp-disclosure.ts`). The
service's own query code is not here. Settling it needs a probe against
DeepCRM with a real subject, or its repository.

CL-V1 (reply), CL-V3 (ticket from a conversation) and CL-V4 (outbox send) have
their surfaces confirmed to exist
(`api/src/mcp/tools/clients-send.ts:132`, `clients-conversation-actions.ts:148`,
`clients-outbox.ts:198`, builtin `clients_reply`) but were not diffed: open.

## Agents and automation (AG)

Eval file: [agents-and-automation.md](../../evals/agents-and-automation.md).
Excluded as plan-changed: AG-B1, AG-B2 (agent search before/after), AG-F, AG-O,
AG-Q1, AG-Q7, AG-H1, AG-U1 and the permissions-track cases AG-H2, AG-H3.

| Case | Recorded |
| --- | --- |
| AG-B4 | Of the automation kinds, the shell search reaches **agents only**, by name and role, in the browser (`hooks.ts:174-180`). Dashboards, workflows, triggers, runs, task sets and skills are not searched (shell-search section). |
| AG-V1 | Create an agent: route `POST /api/agents` (`api/src/routes/agent-creation-routes.ts:27`); builtin `agent_create` (`packages/runtime/src/builtin-agent-tools.ts:98`, an identity write for the global-agent catalogue, `worker/src/run/execute/global-agent-catalogue.ts:32`); MCP `nessie_agent_create` (`api/src/mcp/tools/agents.ts:198-226`): scope `agents_write`, requires `visibility`, starts with the ordinary tools and no browser, research or app access. |
| AG-V2 | Create a trigger: route `POST /api/agents/:agentId/triggers` (`api/src/routes/triggers.ts:80`); builtin `agent_trigger_create` (`builtin-agent-tools.ts:398`), reached only through the explicit `project_operator` grant (`worker/src/run/project-operator-admission.ts:310`); MCP `nessie_agent_trigger_create` (`api/src/mcp/tools/agent-triggers.ts:64-80`): `admitAgentTriggerCreate` then `createAgentTriggerAsPerson`, person only. |
| AG-V3 | Set tool access: builtin `agent_tool_access_set` (`builtin-agent-tools.ts:323`, run at `worker/src/run/pa-tools/agent-access.ts:178`); MCP `nessie_agent_access_set` (`api/src/mcp/tools/agent-access.ts:114-145`): `tools` for anyone who may edit, `grants` and `browser` for an organisation owner or admin, and "Only a person can change this" (`isPerson` check `:123`); it writes only the keys named so concurrent changes do not undo each other (`:141-143`). |

Model cases: AG-B3, AG-Q2..Q6, AG-Q8 packaged.

## External apps (EX)

Eval file: [external-apps.md](../../evals/external-apps.md). The gated cases
(EX-F, EX-H, EX-U and the Q bank) belong to step 2 coverage reporting and are
not classified baseline-only.

| Case | Recorded |
| --- | --- |
| EX-B2 | `ticket_search_remote` (`worker/src/run/pa-tools/ticket-search.ts:192-250`). **Disconnected:** no source at all gives "You have no projects with a connected Jira, Linear, Trello or GitHub source." (`:213-218`); a source whose connection is missing, needs reauthorising or whose owner left is listed under "Could not ask N source(s)" with the reason (`packages/team-admin/src/board-source-search.ts:55-70,120-124`). **Slow:** each source fetch aborts after `SOURCE_FETCH_TIMEOUT_MS = 10_000` (`packages/board-sources/src/http.ts:27,99-103`); the abort surfaces as the thrown error's own message in the same "Could not ask" list (`board-source-search.ts:131-138,70`), not as a "timed out" state; sources are asked in parallel (`:115-140`), so one slow source costs up to 10 s of the call and the others' results still return. The partial result is never presented as complete ("A partial answer must never read as a complete one", `ticket-search.ts:243-249`). |

Open, classified baseline-only, not measured: EX-B1 (needs the fixture's
connected sources), EX-B3 (tool-catalog cost per lane; needs a running
catalogue assembly, not model-free by tracing).
