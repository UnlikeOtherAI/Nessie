# F — Team-defined structure, cross-entity links, search and the admin's data layer

> Checked independently on 2026-12-10. Corrections are listed under [Verification](#verification-2026-12-10) at the end of this file and override the text they name.

Research for the Nessie ontology proposal, section F of six. It maps how Nessie
works today. Section 8 lists implications; nothing here is a design.

Tree `ba3d2a2240`, 2026-12-09. Every count is a script over this tree: `rg` for
text patterns, a small Node script for `api/prisma/schema.prisma` and the route
tables. Tests are excluded unless a test is the subject. A "literal mention" is
a quoted string in non-test source, so a comment that quotes an event name
counts too; where that changes the number I say so. I ran nothing: no build,
no server, no database, so every request count in section 4 is read from code.

## 0. The numbers in one table

| What | Count | How |
| --- | --- | --- |
| Prisma models / enums | 635 / 237 | `^model` / `^enum` in `api/prisma/schema.prisma` |
| Foreign-key relation fields / models they point at | 1,342 / 229 | scalar `@relation(fields: […])` fields, grouped by referenced model |
| Models holding a relation to Organization / User / Team / Agent | 208 / 95 / 84 / 79 | same script |
| … to Run / Executor / Thread / Project / Attachment / Channel / Message / KnowledgePage / Task | 41 / 36 / 28 / 27 / 26 / 23 / 22 / 17 / 17 | same script |
| API route path literals | 1,233 distinct `/api…` (666 GET) | `app.<method>('/api…')` in `api/src`, non-test |
| Distinct paths under `/api/comms` `/api/knowledge-base` `/api/agents` | 148 / 76 / 74 | same |
| GET sub-resources of one agent / one page / one executor | 46 / 25 / 14 | `/api/agents/:agentId/…`, `/api/knowledge-base/pages/:id/…`, `/api/executors/:id/…` |
| Admin route entries / lazy page registrations | 312 / 283 | `path:` tokens and `lazyElement(` in `admin/src/router*.tsx` and `admin/src/family/*/routes.tsx` |
| Admin source | 3,898 files, 407,422 lines | `.ts`/`.tsx` under `admin/src` |
| Facade directories / files / lines | 124 / 652 / 57,513 | `admin/src/facades` |
| Query-key modules / exported key families | 92 `keys.ts` / 111 `*Keys` | `admin/src/facades/**/keys.ts`; `export const …Keys` under `admin/src` |
| Read hooks / mutation hooks | 553 / 670 | `useQuery(` + `useInfiniteQuery(`; `useMutation(` + `useContentMutation(` |
| Cache calls | 561 `invalidateQueries` (242 files), 69 `setQueryData` (82 files) | `admin/src` |
| WebSocket event names / typed map keys / scope kinds | 45 / 44 / 8 | `packages/schemas/src/realtime-ws.ts`, `realtime-ws-event-map.ts` |
| Admin files that branch on a catalogued event | 24 | section 4.3 |
| Exported path builders / `useOpenRoute` call sites | 181 / 398 | `export const/function …Path` ; `useOpenRoute(` |
| Chat surface components / metadata keys | 33 / 28 | `packages/schemas/src/chat-surface-wire.ts:6-49` |
| Kinds the one link builder knows | 16 | `packages/schemas/src/resource-links.ts:14-35` |
| Kinds in global search / requests it makes | 9 / 9 | section 3.2 |
| `UserAlert` kinds / nullable target id columns / indexes | 29 / 30 / 22 | `api/prisma/schema.prisma:3662`, `:3556` |

## 1. Team-defined structure

### 1.1 Every mechanism

| Mechanism | Definition and shape | Values | Scope | Validation | Agent reads / writes | Searchable, filterable | Points at another kind? |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Ticket custom field | `TaskFieldDefinition` row (`task_field_definitions`, `schema.prisma:2343`): `type` enum of 7 (`:677`), `options Json`, `config Json`, `position`, `showOnCard` | `Task.fieldValues` JSONB keyed by definition id, one GIN index | project | one writer, `validateFieldValuesPatch` → `FIELD_UNKNOWN`, `FIELD_VALUE_INVALID` (`packages/team-admin/src/task-fields.ts:271-290`); a type is immutable | read `ticket_fields_read`, PA only (`packages/runtime/src/builtin-ticket-tools.ts:180`); write `ticket_update.fieldValues` (`worker/src/run/pa-tools/tickets.ts:262`); MCP has neither: no file under `api/src/mcp` mentions `fieldValues` | not in ticket search (section 3.3); board filter for `select`/`multi_select` only (`packages/team-admin/src/board-placement.ts:393-399`) | no. `relation` and `agent` were cut as "a query language in disguise" and speculative (`docs/plans/2026-09-05-project-boards-external-sources-and-custom-fields/custom-fields.md:26-30`); `user` holds a `UserId` |
| Ticket type | `TaskType` row (`schema.prisma:2969`): `boardId`, `normalizedName`, `role standard\|epic`, colour, mark, `position` | `Task.typeId` | board | writer's rule in three places (`docs/standards/ticket-types-and-epics.md:70-81`) | set through `typeId` on create/update and a `ticket_search` filter; define and delete are MCP-only (`nessie_task_type_*`, `api/src/mcp/tools/task-types.ts`) | filter `?type=`, search `typeId` | no. An epic holds tickets through `Task.parentTaskId` |
| Board label | `TaskLabel` row (`schema.prisma:2926`) + `TaskLabelLink` (`:3005`) | join rows | board | `LABEL_NOT_ON_BOARD` (`docs/standards/ticket-activity.md:292-297`) | `ticket_labels_read`, `ticket_label_create` (PA); `nessie_label_*` (MCP) | filter only | no |
| Board column | `BoardColumn` row (`schema.prisma:2624`): `stateBindings Json`, `position`; `TaskBoardPlacement` pins a ticket | placement rows | board | routes behind `requireProjectModifier` (`docs/standards/ticket-types-and-epics.md:174-180`, same gate) | read in every board read; `ticket_move` | filter, never search | to a status category through `stateBindings` |
| Table column | `td.columns` row in the team's own Postgres database; one physical column `c_<hex>` per column (`docs/standards/team-tables.md:202-217`) | typed column: `text` (5 formats), `integer`, `decimal`, `boolean`, `date`, `instant`, `enum` (`packages/schemas/src/team-data/columns.ts:27`, `:34-39`) | team, or one project | zod discriminated union (`packages/schemas/src/team-data/columns.ts:74-82`) plus the column's Postgres type | 9 `table_*` builtins (`packages/runtime/src/builtin-table-tools.ts`) and 9 `nessie_table_*` MCP mirrors (`api/src/mcp/tools/tables.ts:87-162`), including `table_create`, `table_alter` | `table_query` filters `contains`/`startsWith`; no secondary index (`docs/standards/team-tables.md:405-406`); not in global search | no. Only `inTable`/`notInTable`, a lookup into one column of one other table; "row links between tables and wider joins wait for real use" (`docs/plans/2026-11-17-team-databases/overview.md:182-185`) |
| CRM field | DeepCRM's own definition, mirrored as `CrmFieldDefinitionSchema` (`packages/schemas/src/comms-crm-records.ts:108-123`): 17 writable types plus `unsupported` (`:5-24`), `multiple`, `options`, `config`, `targetObjectIds` | in DeepCRM; "No CRM values are stored in Nessie" (`docs/standards/clients-crm-records.md:416`) | team | DeepCRM, judged against the authority and schema versions (`:87-89`) | `clients_crm_read`, `clients_crm_record_write`, `clients_crm_schema_write` (`:411-412`) | CRM record picker searches (method UNCONFIRMED) | **yes**: `reference` fields with `targetObjectIds`, and typed relations with direction and cardinality (`:132-151`) |
| CRM lifecycle stage | DeepCRM option metadata with stable keys | on records | team | whole list written against the schema version (`docs/standards/clients-crm-records.md:309-322`) | stage read and set through the CRM tools | filter `?stage=<key>` | no |
| Contact list | `CommsContactList` (`consentRequired`) | members are CRM record references: `CommsContactListMember.authorityId` + `providerRecordId` (`schema.prisma:17205`) | team | list rules | MCP `nessie_clients_contactlist_*` (create, rename, delete, members) | no | a list has no columns; it is a set of CRM records |
| Dashboard source and widget | `DashboardDataSource` (`schema.prisma:12419`): HTTP origin/path or a static upload, `transform`, `outputColumns Json`; widget definitions in JSON, 8 kinds (`packages/schemas/src/dashboards.ts:297-306`) | datasets per refresh | team or organisation | binding checked at write and at read: every column a widget names must exist with a renderable type (`packages/schemas/src/dashboard-binding.ts:1-13`) | 17 `dashboard_*` builtins (`packages/runtime/src/builtin-dashboard-tools.ts`, e.g. `dashboard_source_probe` `:113`, `dashboard_source_create` `:156`, `dashboard_widget_add` `:259`) | no | no. Sources are HTTP or static; tickets reach a dashboard only through an agent tool that reads the ticket pool as scalars (`worker/src/run/pa-tools/dashboard-ticket-data.ts:1-45`) |
| Ticket checklist, to-do template | `TaskChecklist` (`schema.prisma:8072`) + `TaskChecklistStep` rows (`:8093`); `AgentTodoTemplate` per agent (`:6631`) | typed rows | ticket; agent | create, reorder and edit rules (`docs/standards/ticket-activity.md:448-454`) | `nessie_task_checklist_read/write` (MCP); worker checklist tools | no | no |
| Workflow definition | `WorkflowTemplate` (`schema.prisma:6813`): `graphJson`, `triggersJson`, `variableSchema`, `bindingSchema`, all JSON | run rows | organisation, installed per organisation | UNCONFIRMED: I did not read the validator | UNCONFIRMED | no | bindings name agents, tools and channels (shape not read) |
| Contact form, signup form | `ContactForm` (`schema.prisma:18562`), `NewsletterSignupForm` (`:17889`) with a `fields Json` list (`:18579-18580`) | submissions | team | `fieldsRule` (`packages/schemas/src/contact-forms.ts:98`), `emailFieldRule` (`packages/schemas/src/newsletter-signup.ts:96`) | `nessie_contactform_*` (9 MCP tools) | no | by key string: a field's `propertyKey` names the CRM property it writes (`packages/schemas/src/contact-forms.ts:86-92`) |
| Person status | `UserStatus` rows, one active per person (`GET /api/statuses`, `admin/src/facades/statuses/hooks.ts:22-28`) | presence | person | none read | none | no | no |

Three more are small and worth naming: `Board.filter Json` (a saved board
filter), `td.views` (a saved table query, no history row), and a third label
system on documents, `PageLabel` (`schema.prisma:10948`), beside `TaskLabel`
and `FinanceCashLabel`.

### 1.2 The same idea, "a team adds a field", implemented six ways

| | Ticket custom field | Table column | CRM field | Form field | Dashboard source column | Contact import column |
| --- | --- | --- | --- | --- | --- | --- |
| Definition lives | main database row | the team's own database | DeepCRM | inside the form row | `outputColumns Json` on the source | a staged table, for one import |
| Value lives | JSONB on `tasks` | a real typed column | DeepCRM | the submission row | a dataset row | CRM records, once imported |
| Type vocabulary | 7 | 7 kinds, 5 text formats | 17 + `reference` | fixed kinds | 4 (`string`, `number`, `boolean`, `datetime`) | proposed from the file header |
| Scope | project | team or project | team | team | team or organisation | team |
| Agent may define it | no (person only) | yes | yes, with a human approval | yes, through MCP | yes, by creating a source or a widget | n/a (columns exist for one import) |
| Agent may write values | PA yes, MCP no | yes | yes | n/a (a visitor fills it) | n/a (a refresh writes it) | yes, through the import |
| Indexed | GIN, containment only | no | DeepCRM's | no | n/a | n/a |
| Can point at a record | no (`user` only) | no | yes | no | no | no |

Five columns of that table each define a type vocabulary (ticket fields, table
columns, CRM fields, form field kinds, dashboard columns); none reuses another.
Only DeepCRM's has a reference type.

### 1.3 Findings

- **Scope differs per mechanism.** A custom field belongs to a project, a type
  or label to a board, a table to a team, a CRM field to a team through an
  external product, a workflow to an organisation. Only forms and to-do
  templates are scoped to a team in Nessie's own database, and neither is a
  record type; Tables are team-scoped and live outside it.
- **Tables cannot see the rest of Nessie and nothing can join to a table.** Each
  team's tables sit in database `ntd_<team id>`; the main database "keeps no
  copy" (`docs/standards/team-tables.md:202-208`), and no SQL written by a
  person or a model reaches it (`:335-352`).
- **Agents get a different answer per mechanism.** The Personal Assistant can
  set a custom field and create a label; a paired MCP client can create and
  delete types and labels but cannot read a field definition or set a value.
- **Custom field values are invisible to search.** The ticket search document
  is `title ‖ purpose ‖ detail` plus the external key
  (`packages/team-admin/src/project-task-hybrid-search.ts:68-71`, `:88-96`).
- **Typed structure with references exists in exactly one place**, DeepCRM, and
  it is the one store Nessie does not own.
- **One standard forbids the obvious shortcut.** "Do not add an entity context,
  generic base page, new service locator or second routing system merely to
  make folders look uniform" (`docs/standards/admin/architecture.md:15-18`). A
  shared entity layer has to be argued against that sentence, not around it.

## 2. Cross-entity references in content and UI

### 2.1 How a reference is written down today

| Reference is written as | Example | Where |
| --- | --- | --- |
| A nullable foreign-key column per kind on the subject | `UserAlert` has 30 nullable `*Id` columns, 22 single-column indexes and 31 relations | `api/prisma/schema.prisma:3662` |
| The same, on the object | `Attachment` carries 7 owner columns (`messageId`, `knowledgePageId`, `emailMessageId`, `commsMessageId`, `taskId`, `taskCommentId`, `executorCommandId`) | `schema.prisma:11354` |
| An incoming foreign-key column per model | 17 models hold an `*AttachmentId` column (User, Organization, Project, Agent, `McpCatalogEntry`, finance records…) | script over `schema.prisma` |
| `(type, id)` columns | `Favorite.targetType`/`targetId` (enum of 3: `agent channel user`, `schema.prisma:357`, `:4508`); `DashboardGrant.resourceType`/`subjectType` (`:12647`); `DashboardEmbedPlacement.targetType`; `MandatoryActionRequirement.scopeType`; `DisclosureGrant.audienceKind`; `AuditLog.resourceType`; `MessageBasisScope`, `RunBasisScope`, `KnowledgePageVersionBasisScope` | `schema.prisma:4309`, `:4458` |
| A many-to-many row | `TaskDocumentLink` (`:10530`), `TaskLabelLink` (`:3005`), `KnowledgePageLink` (`:10930`) | |
| A JSON blob on a message | `message.metadata.<key>`, one key per presentation | `packages/schemas/src/chat-surface-wire.ts:6-34` |
| Text in content | `@Name` mentions, `data-kb-page-id` anchors in document HTML | `packages/schemas/src/chat-mentions.ts:1-18`, `packages/knowledge/src/native-links.ts:4-8` |
| A path string | any in-app path an agent writes | `admin/src/components/shared/MessageLink.tsx:8-9` |
| A key string | a form field's `propertyKey` naming a CRM property | `packages/schemas/src/contact-forms.ts:86-92` |
| A compound key | a CRM record is `(authorityId, objectId, recordId)` in `CommsCrmRecordWatch`, `(authorityId, recordType, providerRecordId)` in `CommsContactRecordLink` (`schema.prisma:16927`), and 3 or 4 path segments in its address | `admin/src/router-clients-routes.tsx:59-66` |

There is no `nessie://<kind>/<id>` URI. The `nessie://` scheme is used twice,
for `auth/callback` and a browser-window event (`admin/src/lib/external-auth-callback.ts:8`,
`admin/src/lib/browser-window.ts:19`).

### 2.2 From one kind to another

| From → to | Mechanism | Stored | Reverse shown? | Agent sees it? |
| --- | --- | --- | --- | --- |
| message → message | `MessageReference` part, `MessageRefChip` | `metadata.messageRef` (`chat-surface-wire.ts:8`) | no | UNCONFIRMED |
| message → tickets | `Tickets` part; the admin fetches exactly those ids (`admin/src/components/features/channels/TaskListPresentation.tsx:17-18`, `:49`) | `metadata.taskIds[]` (`chat-surface-wire.ts:13`) | no; no table has both a `messageId` and a `taskId` column | ids only |
| message → CRM records | `RecordList` part | `message_reference_lists.sources Json` (`schema.prisma:4262`) | no | UNCONFIRMED |
| message → table, dashboard, conversation, run, to-do, outbox, research, workflow run | one component and one metadata key each (`chat-surface-wire.ts:6-34`) | `metadata.<key>` | no | per tool |
| message → person, agent | `@mention`, two kinds | `metadata.mentions.userIds`/`agentIds` (`chat-mentions.ts:1`, `:16-18`) | as an alert only (`alert.created`, kind `mention`) | ids only |
| document → document | wikilink anchor, rewritten on every version (`native-links.ts:98-145`) | `knowledge_page_links` | **yes**: `BacklinksPanel`, `GET /api/knowledge-base/pages/:pageId/backlinks`, limit 50 (`packages/knowledge/src/native-links-queries.ts:4`, `:22-44`) | UNCONFIRMED |
| ticket → document | `TaskDocuments`, `TaskDocumentLinks` | `task_document_links` | **no**: the only reader selects by `taskId` (`packages/team-admin/src/task-document-links.ts:83-100`) | no MCP or worker tool calls the `/links` routes (0 hits) |
| ticket → file | attachments section | `attachments.task_id`, `task_comment_id` | through the ticket | `ticket_attachment_list` |
| ticket → ticket | epic field, `Task.parentTaskId` | column on `tasks` (`schema.prisma:7923`) | **yes**: "Tickets in this epic", progress | `ticket_read` |
| ticket → client conversation | `TaskClientConversationLine` | `comms_conversation_tickets` (`schema.prisma:16020`) | **yes** on the conversation (`ConversationTicketsChip`), not on the customer | MCP `nessie_clients_conversation_tickets_list` |
| contact → CRM record | assignment | `CommsContactRecordLink` | person page, Conversations | yes |
| CRM record → CRM record | DeepCRM relation | DeepCRM | **yes**: Relationships tab with inverse labels | yes |
| person, agent, channel → Starred | `Favorite` | `(userId, organizationId, targetType, targetId)` | n/a | no |
| anything → alert | one nullable column per kind | `user_alerts` | bell and `/alerts` | no |
| file → its owner | 7 outgoing columns, 17 incoming | two directions | **no** "where is this file used" | `attachment_read` |
| document → whatever owns it | `KnowledgePage.spaceId`, `projectId`, `channelId`, `threadId`, `userId`, `privateToAgentId`, `taskId` | `schema.prisma:10429` | no | per tool |
| run → what it read | `RunBasisScope.scopeType`/`scopeId` | `schema.prisma:4458` | UNCONFIRMED | — |
| calendar event → anything | none: `NessieCalendarEvent` has attendees as a text array and no target (`schema.prisma:19231`) | — | — | — |
| table row → anything | none: no reference column kind (`packages/schemas/src/team-data/columns.ts:27`) | — | — | — |

### 2.3 Components

There is no shared link, pill or preview component for entities. Counted by
file name under `admin/src/components` (non-test): 9 `*Chip.tsx`, 14 `*Link*.tsx`,
60 `*Card*.tsx`, 25 `*Preview*.tsx`, 36 `*Picker*.tsx`. The ones that point at a
record are each written for one pair:

| Pair | Component | Own implementation because |
| --- | --- | --- |
| any in-app path | `MessageLink` | a path string, opened through `useOpenRoute` |
| message → message | `MessageRefChip` | reads `metadata.messageRef` |
| message → tickets | `TaskListPresentation`, `TicketDialogOverChat`, `TicketReferenceAction` | reads `taskIds`, fetches `GET /api/tasks?ids=` (`admin/src/components/features/channels/TaskListPresentation.tsx:17-18`, `:49`) |
| ticket → epic | `EpicChip`, `TaskEpicChildrenSection` | reads the board read's `epics` |
| ticket → document | `TaskDocuments`, `TaskDocumentLinks`, `TaskDocumentLinkPicker` | reads `/links` and `/pages` |
| ticket → conversation | `TaskClientConversationLine` | reads `clientConversation` on the ticket |
| conversation → tickets | `ConversationTicketsChip`, `ConversationTicketDialog` | reads the conversation's tickets; each opens through the project board's `?task=` |
| document → document | wikilink anchors, `BacklinksPanel` | HTML attributes |
| message → CRM records | `ReferenceListPresentation` | `metadata.referenceList` |
| message → table, dashboard, conversation, run, to-do, outbox | `TableCard`, `DashboardPresentation`, `ConversationCard`, `ResearchRunCard`, `TodoProgressCard`, `OutboxRequestCard` | one per kind, dispatched in `admin/src/components/features/channels/ChatMessageSurface.tsx:113-194` |
| CRM record → CRM record | `CrmRelatedRecords`, `CrmReferenceInput` | DeepCRM catalogue |
| file | `AttachmentViewer`, `MessageAttachments`, `AttachmentFileButton`, `ChannelFileTile` | the owner decides the arm |
| run → its source | `ManagedRunSourceLink`, four kinds | a label table inside the component (`admin/src/components/features/agents/ManagedRunSourceLink.tsx:26-33`) |

Where the rest live, relative to `admin/src/components/`:
`features/channels/MessageRefChip.tsx`, `features/channels/TicketDialogOverChat.tsx`,
`features/channels/TicketReferenceAction.tsx`, `features/channels/ReferenceListPresentation.tsx`,
`features/channels/ConversationCard.tsx`, `features/channels/TodoProgressCard.tsx`,
`features/tables/card/TableCard.tsx`, `features/dashboards/DashboardPresentation.tsx`,
`features/deep-water/ResearchRunCard.tsx`, `features/comms/outbox/OutboxRequestCard.tsx`,
`features/comms/crm-records/CrmRelatedRecords.tsx`, `features/comms/crm-records/CrmReferenceInput.tsx`,
`features/projects/kanban/board-epics.tsx` (`EpicChip`), `features/projects/kanban/TaskEpicChildrenSection.tsx`,
`features/projects/kanban/TaskDocuments.tsx`, `features/projects/kanban/TaskDocumentLinks.tsx`,
`features/projects/kanban/TaskDocumentLinkPicker.tsx`, `features/comms/tickets/ConversationTicketsChip.tsx`,
`features/comms/tickets/ConversationTicketDialog.tsx`, `shared/AttachmentViewer.tsx`,
`shared/MessageAttachments.tsx`, `shared/AttachmentFileButton.tsx`,
`features/channels/panels/ChannelFileTile.tsx`.

- **Who may read a file is decided per kind** in one 442-line predicate with
  arms in a fixed order: executor command, message, email message, comms
  message, ticket, document page, then the uploader
  (`packages/dashboard/src/services/attachment-access.ts:304-442`, arms at
  `:355`, `:388`, `:399`, `:409`, `:420`, `:429`, `:440`).
- **A person's or an agent's name is copied into other records** and repaired by
  a sweep over every task cache entry when the directory changes
  (`admin/src/facades/tasks/identity-reference-cache.ts:12-32`).
- **"Copy link" exists for six kinds and nowhere else**: message, call, table,
  client conversation, document, public document link. Each is its own
  implementation with its own string key in its own catalogue. No file under
  `admin/src/components/features/projects`, `…/agents` or `…/comms/crm-records`
  writes to the clipboard, so there is none for a ticket, an agent, a project,
  a person or a CRM record.
- **Pasting an internal link gives a plain anchor.** I found no code that
  recognises a pasted internal path: a search for `unfurl`, `linkPreview`,
  `parseInternalLink` and `detectInternalLink` over `admin/src`,
  `packages/schemas/src`, `worker/src` and `api/src` returns only the email
  composer's preview of external links (`admin/src/facades/email-media/hooks.ts`).
- **One path builder covers 16 kinds** and is used by both sides:
  `buildNessieResourcePath` (`packages/schemas/src/resource-links.ts:6-38`),
  called at seven sites outside its package: the agent's `nessie_link`
  (`worker/src/run/nessie-resource-link.ts:1-8`) and alert dispatch
  (`worker/src/control/attention-dispatch.ts`) in the worker; three API sites
  (`api/src/services/knowledge-attachment-save.ts`, `api/src/mcp/tools/channels-inbox.ts`,
  `api/src/routes/connected-mail-bridges.ts`); two admin sites
  (`admin/src/facades/alerts/hooks.ts`, `admin/src/components/features/agents/todos/TodoThreadLink.tsx`).
  It knows agent, executor, terminal, trigger, task set, channel, conversation,
  message, project, board, ticket, dashboard, space, document, app, connection.
  It does not know person, CRM record, mail thread, file, calendar event, table,
  table row or run.
- **Everything else spells the address.** `admin/src` has 181 exported
  `…Path` builders: 66 in `facades/`, 59 in components and pages, 31 in `lib/`,
  22 in `navigation/`, 3 elsewhere. On top of those, literal address spellings remain:
  `/admin/agents/${` 61 times in 46 files, `/channels/${` 78 in 53,
  `/projects/${` 75 in 50, `/comms/customers/` 14 in 10, `/board?task=` and
  `?task=${` 21, `/dashboards/${` 11, `/admin/computers/${` 6 (`.ts`/`.tsx`,
  `/api/` paths excluded).
- **One layering rule forces a second spelling.** "Spelled as
  `navigation/computers.ts` `computerPath` spells it: a facade sits below the
  navigation layer and cannot import it" (`admin/src/facades/alerts/hooks.ts:182-184`).

## 3. Search

### 3.1 Endpoints and entry points

| Search | Route | Kinds | Matching | Ranking, paging | Scope |
| --- | --- | --- | --- | --- | --- |
| Global box, results page, native overlay | 9 reads (3.2) | 9 kinds | per kind | per kind, no cross-kind order | selected team |
| Ticket | `GET /api/tasks/search` (`api/src/routes/tasks.ts:194-241`) | ticket title, purpose, detail, external key | `fulltext` (tsvector) or `semantic` (hybrid) | activity order, or epic order; signed cursor | accessible projects in the team |
| Messages in a channel | `GET /api/channels/:channelId/messages/search`, the same handler (`api/src/routes/search.ts:60-62`) | messages | `fulltext` or `semantic` | cursor (`after`, `before`) | that channel |
| Document | `POST /api/knowledge-base/search` | pages | `keyword` or `hybrid` (tsvector + vector, 309 lines) | per-passage score, limit 20 | readable spaces |
| Memory | `POST /api/thoughts/search` (`api/src/routes/thoughts.ts:113`) | thoughts | `lexical` or `hybrid` (RRF in SQL functions) | limit 20 | the caller's audience |
| Channel | `GET /api/channels/search` | channel label, description | `contains`, case-insensitive (`api/src/services/channel-directory.ts:360-361`) | limit ≤ 50, min 2 characters | team |
| Project | `GET /api/projects/search` (`api/src/routes/project-reads.ts:85-107`) | project name, description | directory query | limit 20, no paging | team |
| Contact | `GET /api/comms/contacts/search` | contacts (channel identities) | local strings (`api/src/services/comms/contacts/list.ts:271-286`) | limit 10 | team |
| Agent mailbox | `GET /api/agents/:agentId/mailbox/search` | agent mail | tsvector + vector (`packages/runtime/src/agent-mail-search.ts`) | — | that agent |
| App catalogue, Agent Store | `packages/mcp-manage/src/apps/app-search.ts`, `packages/team-admin/src/agent-store/catalogue/search.ts` | apps, listings | tsvector + trigram | — | — |
| Mailbox | `GET /api/mail/inbox/threads?query=&from=&to=&subject=&since=` (`admin/src/facades/mail/inbox-hooks.ts:231-245`) | mail threads | provider query, UNCONFIRMED | cursor | one mailbox |
| Tables | `table_query` | rows of one table | literal `contains`/`startsWith`, no index | signed cursor | one table |
| Section boxes | 33 files with a search input (`type="search"` or `role="searchbox"`): finance 10, comms 9, pages 3, knowledge 2, agents 2, 7 single files | one section each | not read one by one | — | — |
| Record pickers | 36 files named `*Picker*.tsx` under `admin/src/components`; I opened 15, and 8 of those read a facade hook: tickets (`/api/tasks/search`), contacts (`/api/comms/contacts/search`), documents (three tree reads, no search), CRM records (`useCrmCatalog`, `useCrmDirectory`), banks, cash records, tables, spreadsheets | one kind each | per kind | per kind | — |

Agent-facing search is 13 builtin ids with search or find in the name
(`ticket_search`, `kb_search`, `message_search`, `people_search`, `channel_find`,
`team_search`, `web_search`, …) and 3 MCP ids (`nessie_mail_search`, `nessie_clients_task_search`,
`nessie_finance_client_search`). They do not all run the person's query:

- the worker's `message_search` has its own SQL, "mirroring the api
  searchMessages service", full-text only (`worker/src/run/pa-tools/agent-messages.ts:65-100`);
- `ticket_search` does call the same `searchProjectTasks`
  (`worker/src/run/pa-tools/ticket-search.ts:88`).

### 3.2 There is no search across kinds

`useGlobalSearch` (`admin/src/facades/search/hooks.ts:145-295`) fires nine
reads and merges nine lists in the client:

| Read | Kind | How |
| --- | --- | --- |
| `useUsers()` | people | whole directory, then a client-side substring match on name and email (`:163`, `:168-176`) |
| `useAgents({ scope: 'all' })` | agents | whole list, then a client-side substring match on name and role (`:164`, `:178-185`) |
| `useApps({ query })` | apps | server query (`:165`) |
| `GET /api/channels/search` | channels | limit 20 (`:186-194`) |
| `GET /api/projects/search` | projects | limit 20 (`:196-204`) |
| `GET /api/messages/search` | messages | `mode=fulltext\|semantic`, the client asks for 20 (`:206-215`) |
| `GET /api/tasks/search` | tickets | paged, `mode` (`:217-225`) |
| `POST /api/knowledge-base/search` | documents | `mode=keyword\|hybrid`, limit 20 (`:229-237`) |
| `POST /api/thoughts/search` | memory | `mode=lexical\|hybrid`, limit 20 (`:239-247`) |

- One client mode (`fulltext` or `semantic`, `:33`) is spelled three ways on
  the wire: `fulltext|semantic` for messages and tickets, `keyword|hybrid` for
  documents, `lexical|hybrid` for memory.
- Ranking is per kind. The page decides the order of kinds; nothing compares a
  message's score with a ticket's.
- Two of the nine kinds are found by downloading the whole list.
- Five kinds have a vector arm, each with its own SQL: messages
  (`api/src/services/message-search.ts`, 245 lines, and
  `packages/retrieval/src/messages.ts`), memory (`packages/retrieval/src/thoughts.ts`),
  documents (`packages/knowledge/src/native-search-hybrid.ts`), tickets
  (`packages/team-admin/src/project-task-hybrid-search.ts`), agent mail
  (`packages/runtime/src/agent-mail-search.ts`).
- The same rank formula is written three times with different extra terms.
  `fuseHybridCandidates` (RRF with k = 60, a recency term and a use prior,
  `packages/retrieval/src/fusion.ts:1-15`) serves messages and documents
  (`packages/retrieval/src/messages.ts:138`,
  `packages/knowledge/src/native-search-hybrid.ts:263`). Memory repeats the
  fusion in SQL functions with recency and outcome priors capped at 5%
  (`packages/retrieval/src/thoughts.ts:5-10`). Tickets repeat `1 / (60 + rank)`
  in SQL with no other term (`packages/team-admin/src/project-task-hybrid-search.ts:131-133`).
  The header of `thoughts.ts` says the three "share the rank constant … and
  not the recency term", and records that message and document search "have
  not been measured".
- Tickets cannot be filtered in semantic mode: `SEARCH_FILTERS_FULLTEXT_ONLY`
  (`api/src/routes/tasks.ts:200-204`).

### 3.3 What search cannot find

Not in the global search, and with no search across sections: custom field
values, table rows (across tables or at all outside one table's filter), CRM
records outside the contact and record pickers, mail across mailboxes, files by
name or content, calendar events, runs, workflows, triggers, dashboards, contact
lists, finance records, SMS messages, ticket comments ("Comment bodies are not
searched in v1",
`docs/standards/ticket-activity.md:431-433`), board columns, labels and types as
things in their own right, people by role or by what they work on.

UNCONFIRMED: whether document search covers file and spreadsheet page kinds.
`packages/knowledge/src/native-search.ts` filters by project, space and task only (`:45-48`); I did not
read the indexing job.

## 4. The admin's data layer

### 4.1 Keys

- One key module per facade, 92 of them, plus 111 exported `*Keys` families.
  Four rules are enforced by a test: every member sits under its family's
  root (`admin/test/query-key-invariants.test.ts:147`), no two facades claim
  one key (`:237`), a family is declared only in a `keys.ts` (`:271`), and no
  key is spelled as a literal at a call site (`:376`).
- **Keys name the read, not the entity.** `taskKeys` has 22 members, roots
  included (`admin/src/facades/tasks/keys.ts:6-63`): the project list, one
  board's list, the board's cards, a chat list of exact ids, ticket search, one
  presented ticket, comments, attachments, checklist, documents, document links,
  work, epic tickets. One ticket can sit in all of them.
- **Eleven keys are excused from their own root** because a list and a single
  record cannot share a prefix: the optimistic board patch "rewrites every
  match as `TaskRecord[]`", so a single ticket or an assignee list under
  `['tasks']` would be handed a foreign shape
  (`admin/test/query-key-invariants.test.ts:28-63`; `taskKeys.presented`,
  `presentedAll`, `assignees`, `documents`, `projectKeys.insights`, two SMS
  keys, two dashboard keys, two knowledge keys).
- 553 read hooks and 670 mutation hooks; 242 files invalidate and 82 patch.

### 4.2 The same entity on two screens

| Entity | Cache entries it can occupy at once |
| --- | --- |
| Agent | list `agentKeys.all`, list `agentKeys.allScopes`, `agentKeys.detail(id)`, two saved menu projections (`admin/src/facades/agents/queries.ts:46-76`, `admin/src/facades/agents/menu-navigation.ts:17-18`) |
| Channel | `channelKeys.all`, conversation, `channelKeys.navigation`, `channelKeys.agentNavigation` (`admin/src/facades/channels/menu-navigation.ts:14`, `:19`) |
| Ticket | board list, project list, id list, search, presented, saved cards; "unscoped task arrays, listed-ID arrays and ticket-search arrays can contain the same project's rows" (`docs/testing/menu-saved-reads.md:81-82`) |
| Document | `knowledgeKeys.page(id)`, `pageInfo(id)`, a tree row in `pages(spaceId)`, a search hit with passages, a saved knowledge read (`admin/src/facades/knowledge/hooks.ts:185-238`, `admin/src/facades/knowledge/finder-hooks.ts:136`) |

- A channel roster needs **two** requests because the default list omits
  system agents: `useChannelPlaceableAgents` reads `/api/agents` and
  `/api/agents?scope=all` and merges (`admin/src/facades/agents/queries.ts:102-126`).
- A screen shares an entity with another screen only when both call the same
  hook with the same arguments. Everything else is a second fetch of the same
  record in another shape.
- Prewarming is a hand-written table of which fetch to start on pointer-down
  per destination: 11 kinds are covered, a ticket's own record is not among
  them (`admin/src/navigation/prewarm.ts:1-50`, `:284`).

### 4.3 Realtime events and what each does to the cache

Two ambient connections per tab, each fanned out in the client (an open thread adds one stream of its own, `admin/src/facades/threads/thread-stream.ts:331-350`):

- WebSocket `/api/activity`: the tab subscribes to the union of 8 scope kinds
  (`packages/schemas/src/realtime-ws.ts:80-117`) and every frame is handed to
  every subscriber (`admin/src/facades/agents/activity-socket.ts:223`).
- SSE `/api/events/stream`: one per session, resumed with `last-event-id`
  because a reopen from nothing replayed the user's retained backlog, "up to
  5,000 events, each refetching its queries at once"
  (`admin/src/facades/realtime/event-stream.ts:44-54`). 13 `useEventStream`
  sites read it.
- The shell alone mounts at least 7 subscriptions: `useAgentRealtime` in
  `admin/src/layouts/admin-shell/useAdminShell.ts:83` and again inside
  `DashboardRealtimeProvider` (`admin/src/layouts/AdminShellLayout.tsx:487`,
  `admin/src/providers/DashboardRealtimeProvider.tsx:51`),
  `useExecutorRealtime` in the same hook, and at `AdminShellLayout.tsx:232-242`
  thread activity, comms, DeepWater and DeepCRM events. The two `useAgentRealtime`
  instances install the same 280-line handler twice, so each frame is
  classified twice and each invalidation issued twice. A family page adds a
  third (`admin/src/family/lists/FamilyListsPage.tsx:45`, `admin/src/family/notes/FamilyNotesPage.tsx:39`).

| Event | Effect in the admin | Where (a bare `:n` is in `admin/src/facades/agents/realtime.ts`) |
| --- | --- | --- |
| `agent.status` | patched in place: agent list and status keys | `admin/src/facades/agents/realtime.ts:135-173` |
| `agent.updated` | record re-read and patched; up to 6 families invalidated | `:189-206` |
| `agent.tool.start`, `agent.tool.end`, `agent.spawned`, `run.updated` | 4 to 6 agent families invalidated | `:175-214` |
| `agent.todo.updated` | one to-do invalidated | `:251-256` |
| `agent.iteration` | **nothing**: published in one place, named by no client | `worker/src/run/execute/run-loop-lifecycle.ts:151` |
| `task.updated` | `taskKeys.all`, all iterations, all presented tickets | `:216-231` |
| `task.activity` | 8 keys, including the project's whole task list and so every board's cards | `:233-249` |
| `board.updated` | boards, project tasks, sources, labels, types; ticket rules when flagged | `:300-326` |
| `dashboard.updated` | 2 keys | `:292-298` |
| `conversation.updated` | `taskKeys.all`, outcome jobs, the thread, the agent's conversations, the inbox root | `:261-272` |
| `message.new` | `channelKeys.all` (every channel list), agent caches, the open thread | `:279-290` |
| `message.reply`, `message.reply.meta`, `message.updated`, `message.disclosure.changed`, `card.updated`, `app.connection.updated` | thread and card keys | `:274-277`, `:337-379` |
| `integration.product.updated` | delegated | `:332-335`, `admin/src/facades/integrations/deep-crm-events.ts` |
| `approval.needed`, `approval.resolved` | delegated | `admin/src/facades/approvals/realtime.ts` |
| `comms.updated`, `comms.contacts.updated` | comms and reference-list keys | `admin/src/facades/comms/realtime.ts:36-45`, `admin/src/facades/channels/reference-list-realtime.ts:12-14` |
| `mail.changed`, `mail.account.updated`, `mail.send.settled` | mail keys | `admin/src/facades/mail/hooks.ts:83-166`, `admin/src/facades/mail/inbox-hooks.ts:116-202`, `admin/src/facades/channels/inbox-hooks.ts:17` |
| `call.incoming`, `call.updated`, `call.invite.updated` | call state | `admin/src/facades/calls/hooks.ts:33-61`, `admin/src/facades/calls/incoming-call-stream.ts:17-23`, `admin/src/facades/calls/incoming-call-reducer.ts:70-83`, `admin/src/providers/IncomingCallProvider.tsx:194` |
| `directory.updated` (10 kinds), `appearance.updated` | one record re-read in place | `admin/src/bridges/DirectoryRealtimeBridge.tsx:69-90` |
| `executor.*` (5) | executor keys | `admin/src/facades/executors/realtime.ts:78-94`, `admin/src/facades/executors/leases.ts:47-68`, `admin/src/facades/executors/folder-sync.ts`, `admin/src/facades/executors/live-updates.ts` |
| `integration.run.updated` | DeepWater keys | `admin/src/facades/deep-water/events.ts:21`, `:72` |
| `table.changed` | one table, compared against the tab's own write | `admin/src/components/features/tables/query/live/useTableLiveChanges.ts:40-44` |
| `alert.created`, `alert.read`, `thread.read`, `message.deleted`, `message.reaction` | bell, read marks, stream | `admin/src/facades/alerts/hooks.ts:134-148`, `admin/src/facades/threads/activity-hooks.ts:142-166`, `admin/src/facades/threads/thread-stream.ts:306` |
| `subscribed` (reconnect) | every task, iteration and app-connection key invalidated | `admin/src/facades/agents/realtime.ts:102-108` |

All 45 catalogued events are in the table. In the rows above only three
patch a record in place: `agent.status` (`admin/src/facades/agents/realtime.ts:146-171`),
`agent.updated` (through `refreshAgentRecord`, `:202`) and `directory.updated`.
I did not open every delegated handler, so another patch may hide in one.

- **The model is refetch-on-hint.** 561 invalidations against 69 patches in
  the admin; in the central handler 53 against 3. Every event is content-free
  ids, by rule ("the client's refetch is the entitlement check",
  `docs/standards/ticket-activity.md:390-408`).
- **A comment refetches the board.** `task.activity` invalidates
  `taskKeys.forProject(projectId)`, under which each board's cards nest
  (`admin/src/facades/tasks/keys.ts:37-42`).
- **24 files decide what an event means** (one is a comment-only match in
  `admin/src/facades/projects/keys.ts:27`); 36 name an event; the central one
  is in the *agents* facade and imports 13 other facades' key families and 4
  of their handlers.
- **One event is already entity-keyed.** `directory.updated` carries
  `{ kind, id }` for 10 kinds (`packages/schemas/src/realtime-ws-payloads.ts:299-312`)
  and the bridge re-reads that one record and patches it
  (`admin/src/bridges/DirectoryRealtimeBridge.tsx:75-90`). It is the exception:
  each of the other 44 names at most a container, and is answered by refetching
  a family or by local UI state.
- **The server has its own table**: event-name prefix to work section
  (`api/src/realtime/user-event-delivery.ts:7-17`), and 116 non-test files
  under `api/src`, `worker/src` and `packages` name a catalogued event.
- **The catalog is already inconsistent.** `board.updated` is in the zod enum
  of 45 names (`packages/schemas/src/realtime-ws.ts:32-78`) and not in the
  `WsEventMap` type of 44 (`packages/schemas/src/realtime-ws-event-map.ts:13-210`).
- `alert.created` carries 4 of the 29 alert kinds
  (`packages/schemas/src/realtime-ws-event-map.ts:172`); several of the others
  say in the schema that no realtime frame carries them
  (`api/prisma/schema.prisma:3596`, `:3622`, `:3642`).

### 4.4 The read cache and the native admin cache

- **Native admin cache stores the application, not data.** It keeps an accepted
  admin release in CacheStorage and IndexedDB; "API responses are never saved
  there" (`docs/standards/native-admin-cache.md:31-37`). It is irrelevant to
  entity reads.
- **The read cache is eight per-shape projections on disk**, version 2, for
  returning navigation: two agent lists, two channel projections, people,
  executors, knowledge, board cards. The 8 call sites of `useSavedProductRead`:
  `admin/src/facades/channels/menu-navigation.ts:14`, `:19`,
  `admin/src/facades/agents/menu-navigation.ts:17-18`,
  `admin/src/facades/executors/navigation.ts:11`,
  `admin/src/facades/users/menu-navigation.ts:9`,
  `admin/src/facades/knowledge/useSavedKnowledgeRead.ts:23`,
  `admin/src/facades/boards/card-navigation.ts:12`. Each is a schema `pick`;
  the channel one forces every permission flag off
  (`admin/src/lib/navigation-read-projections.ts:36-44`). So one agent has
  five cached forms: two lists, a detail, two saved projections.

### 4.5 Requests to open five screens, counted from the code

Excluded: the shell, which mounts at least 12 read hooks and 7 subscriptions on
every screen. Each count is of `use…(` calls that are not React or UI helpers.
These are floors: one hook can call several endpoints, and a composed hook I
did not open can hide more.

| Screen | Data hooks at the site | Reads once the parent is loaded |
| --- | --- | --- |
| Ticket, `/projects/:projectId/board?task=:id`, default tab, not an epic | 12 distinct reads in the dialog and the sections it mounts (`admin/src/components/features/projects/kanban/TaskDialog.tsx:354-412`) | **12**: `GET /api/tasks/:id`, `/api/tasks/assignees`, `/api/projects/:id/fields`, `/api/projects/:id/boards/:boardId/types`, `/api/agents`, `/api/users`, `/api/projects` (or `/directory`), `/api/projects/:id/boards`, `/api/knowledge-base/tasks/:id/links`, `/api/knowledge-base/tasks/:id/pages`, `/api/tasks/:id/attachments`, `/api/tasks/:id/comments`; a 13th, `/api/projects/:id/sources/:sourceId`, when the ticket is mirrored |
| Document, `/knowledge-base/spaces/:spaceId/items/…/:pageId` | 10: 7 in `admin/src/components/features/knowledge/KnowledgeProvider.tsx`, 2 in `KnowledgeWorkspace.tsx`, 1 in `backlinks/BacklinksPanel.tsx` | **6** resolved: `/api/knowledge-base/spaces`, `/spaces/:id`, `/spaces/:id/pages`, `/pages/:id`, `/pages/:id/backlinks`, `/api/projects`. The page has 25 GET sub-resources in total (`info`, `versions`, `attachments`, `notes`, `publish`, …) |
| Channel, `/channels/:channelId` | 22 hooks in `admin/src/components/features/channels/workspace/ChannelWorkspace.tsx` (one is shell state, one a mutation) | **at least 10**: `/api/channels`, `/api/agents`, `/api/agents?scope=all`, `/api/users`, the conversation, its details, participants, the ticket-work gate, the Personal Assistant state, voice capability. Exact count UNCONFIRMED: 16 of the hooks are composed hooks I did not open |
| Client conversation, `/comms/conversations/:id` | 10 distinct reads: 1 in `admin/src/pages/CommsPage.tsx`, 6 in `admin/src/components/features/comms/CommsQueue.tsx`, 1 in `CommsReader.tsx`, 2 in `CustomerContextPanel.tsx` | **10**: endpoints, conversations, overview team, stages, teams, SMS inbox access, the conversation, the contact, whether the reader manages the endpoint. The server side of each read was not opened |
| Agent, `/admin/agents/:agentId`, About tab | 13 distinct reads: 1 in `admin/src/pages/AgentDetailPage.tsx`, 4 in `admin/src/components/features/agents/page/AgentPage.tsx`, 8 in `AgentAboutTab.tsx` | **at least 12**: `/api/agents/:id`, `/docs`, `/model-funding`, `/managed-run-sources`, `/mailbox`, `/run-failures`, `/triggers?state=live`, `/api/agents`, `/api/channels`, `/api/organizations/current`, `/api/projects`; four of these hooks call two or three endpoints each. One agent has 46 GET sub-resources in total |

The board behind the ticket is read in pieces: the board read returns
`{ tasks, truncated, epics }` only (`packages/schemas/src/task-records.ts:130-142`);
columns, types, labels, field definitions and sources are five more routes.

### 4.6 The same entity in different shapes

| Entity | Shapes and the routes that return them |
| --- | --- |
| Ticket | card `BoardTaskRecord` in the board read; `TaskRecord` from `/api/tasks`, `/api/tasks?ids=`, `/api/tasks/search`; `TaskDetailRecord` with placement, parent and progress from `/api/tasks/:id` (`task-records.ts:160-171`); the same record cached as a list row and as one presented ticket under two unrelated roots |
| Document | `KnowledgePageRecord` from `/pages/:id`; page info from `/pages/:id/info`; tree row from `/spaces/:id/pages`; summaries; search hit with passages (`admin/src/facades/search/hooks.ts:49-60`) |
| Agent | `AgentRecord` from `/api/agents`, `/api/agents?scope=all` and `/api/agents/:id`; `AgentMenuRecord` for navigation |
| Channel | `ChannelRecord`; the navigation pick with `viewerCanPost` and four more flags set to false (`admin/src/lib/navigation-read-projections.ts:36-44`) |
| CRM record | `CrmRecord`, `CrmRecordDetail`, `CrmRecordFields`, contact summaries, each with its own provider filters |
| "Task" | two things share the word: a ticket in `tasks` behind `/api/tasks`, and a client follow-up that is a DeepCRM record behind `/api/comms/tasks` (`api/src/routes/comms/client-tasks.ts:1-16`) |

Other collisions in the schema: four message tables (`Message`, `EmailMessage`,
`CommsMessage`, `AgentMailboxMessage`), three conversation tables (`Thread`,
`EmailConversation`, `CommsConversation`), three label tables, two kinds of
person that are not a member (`CommsContact`, and a CRM person) beside `User`.
Event-shaped tables number 19, from `TaskEvent` to `NessieCalendarEvent`, which
is a meeting. The audit log writes about 109 distinct `resourceType` strings
and about 243 distinct dotted actions, all literals.

## 5. Entity surfaces

| Kind | Owning page | The address needs | In-context doorways | Opened by kind and id? |
| --- | --- | --- | --- | --- |
| Ticket | none of its own: `?task=:id` on `/projects/:projectId/board` (`admin/src/router.tsx:330`; `docs/navigation/deep-links-and-headers.md:107-110`) | project id, ticket id | card and list row, chat ticket list, ticket over chat, epic chip, search result, bell | yes, `kind: 'ticket'` (`packages/schemas/src/resource-links.ts:27`) |
| Document | `/knowledge-base/spaces/:spaceId/items/…/:pageId` (`admin/src/router.tsx:382`); project (`:385`) and agent (`:383`) variants; a redirect (`:233`); a window (`admin/src/router-public-routes.tsx:15`) | space id, page id; the ancestor path is written into the URL | Finder, picker, ticket Documents rows, backlinks, bell | yes, needs `spaceId` (`packages/schemas/src/resource-links.ts:30`) |
| Channel message | `/channels/:channelId/threads/:threadId` with `?messageId=` (`admin/src/router.tsx:267-278`) | channel, thread, message, and a reply root | message chip, bell, any path in a message | yes, 4 ids (`packages/schemas/src/resource-links.ts:21-24`) |
| Person | **none by id**: `/admin/people` (`admin/src/router.tsx:448`) and supervised conversations (`:450`); there is no `GET /api/users/:userId` (`api/src/routes/users.ts:67`, `:328`) | — | `IdentityTile` draws one and opens nothing (`admin/src/components/primitives/IdentityTile.tsx:55-108`, no handler); `PersonPicker`; a mention | no |
| Agent | `/admin/agents/:agentId?tab=` (`admin/src/router.tsx:409`) | agent id | list row, DM row, mention, tile, bell | yes (`packages/schemas/src/resource-links.ts:14`) |
| Customer (CRM record) | `/comms/customers/:provider/:teamId/:recordId` (`admin/src/router-clients-routes.tsx:59`); `/comms/businesses/…` (`:66`); `/comms/records/:provider/:teamId/:objectId/:recordId` (`:63`) | 3 or 4 ids | record picker, contact tile, inbox rows, record list in chat, watch alerts | no |
| Mail message | a thread: `/channels/inbox/mail/:source/:accountId/threads/:threadId` (`admin/src/router.tsx:250`) | source, account, thread | the mailbox list | no |
| File | no route; an overlay over its owner (`admin/src/components/shared/AttachmentViewer.tsx`); bytes at `/api/attachments/:id` (`admin/src/lib/uploads.ts:103`) | owner kind and owner id | attachment button in a message, comment, channel files | no |
| Calendar event | `/calendar` (`admin/src/router.tsx:239`); no `:eventId` route | — | event card in mail (`admin/src/components/features/connected-mail/MailCalendarInviteCard.tsx`) | no |
| Project | `/projects/:projectId` and 11 sub-routes (`admin/src/router.tsx:326-373`) | project id | sidebar, board links, bell | yes (`packages/schemas/src/resource-links.ts:25`) |
| Table row | `/knowledge-base/tables/:tableId/rows/:rowId` (`admin/src/router.tsx:318`), project variant (`:322`) | table id, row id | the grid | no |
| Run | no page of its own: agent Activity tab; a Dev session `/dev/work/:taskId/sessions/:sessionId` (`admin/src/router.tsx:309`); three alert kinds about runs and sessions (`workflow_run_failed`, `task_set_health`, `executor_session`) | — | activity tab, session alerts | no (`terminal` covers a computer session, `packages/schemas/src/resource-links.ts:16`) |

- `useOpenRoute` takes a router `To`, not a kind (`admin/src/navigation/useOpenRoute.ts:7-17`,
  `admin/src/navigation/route-action.ts:6`). It is called at 398 sites; every one already knows the
  path. The navigation framework has no "open this thing".
- The nearest thing to a kind-to-place table is written per alert kind:
  `getAlertLink` is 170 lines of `if (alert.kind === …)` that hand-spell about
  25 addresses and call the shared path builder once
  (`admin/src/facades/alerts/hooks.ts:154-323`).
- **No hover preview exists for any kind.** The only hover popovers are a
  presence list and a text hint (`admin/src/components/shared/presence/PresenceParticipantPopover.tsx`,
  `admin/src/components/primitives/HoverHint.tsx`).
- `IdentityTile` is used in 27 files and `Popover` in 46; neither is an entity
  doorway by itself.
- Admin routes: 312 entries, `/admin` 96, `/finance` 44, `/comms` 40,
  `/projects` 21. One route is `/search`.

## 6. Rule-zero gaps: a relationship in the data with no doorway

| # | Relationship | Doorway that exists | Missing |
| --- | --- | --- | --- |
| 1 | ticket ↔ document link (`task_document_links`) | ticket dialog, Documents | the document's tickets. The only reader selects by `taskId` (`packages/team-admin/src/task-document-links.ts:83-100`); no admin file names a tickets-for-a-document surface |
| 2 | ticket ↔ client conversation (`comms_conversation_tickets`) | a line on the ticket (`admin/src/components/features/projects/kanban/TaskClientConversationLine.tsx`), a chip on the conversation (`admin/src/components/features/comms/tickets/ConversationTicketsChip.tsx`) | the customer's page. No file under `admin/src/components/features/comms/crm-records` mentions a ticket, and `admin/src/components/features/comms/crm-records/CrmRecordDetail.tsx:1-39` imports none |
| 3 | message → ticket, table, dashboard, record | the card in the message | from the ticket: which messages present it. No table has both a `messageId` and a `taskId` column |
| 4 | person → their work | the bell counts for the reader only (`AttentionSummary`, `admin/src/facades/alerts/hooks.ts:22-30`) | a person's open tickets across boards, documents, conversations. A person has no page (section 5) |
| 5 | customer → everything | conversations, notes, follow-ups, relationships, affiliations, finance | tickets made from their conversations (row 2), their mail threads, their documents, the tables that hold them |
| 6 | document → document | backlinks, one pair | backlinks for every other link type; they exist for wikilinks only |
| 7 | file → where it is used | its owner's surface | any list of the 7 outgoing and 17 incoming references |
| 8 | run → what it read and wrote | the agent Activity tab | a person-facing list of `RunBasisScope` rows. UNCONFIRMED: I did not read the activity tab |
| 9 | custom field value → tickets with that value | the board filter for `select` fields | across boards, in search, for the other five types |
| 10 | table row → anything, anything → a table row | — | no reference column kind, no link-builder kind, no alert kind |
| 11 | calendar event → the project, conversation or document it is about | — | the event has no target column |
| 12 | person and agent → star | Starred | any other kind: `FavoriteTargetType` is `agent channel user` |

## 7. Fan-out evidence: Tables

Tables are a recent complete kind: storage, routes, tools, MCP mirrors, a
realtime event, screens. They were integrated on 2026-11-18 (`432ff24487
Integrate team tables`). I listed every non-test file outside the kind's own
folders that names a Tables-specific identifier at HEAD (`tableKeys`,
`useTablesEnabled`, `'table.changed'`, `NESSIE_TEAM_DATA`, `nessie_table_`,
`features.tables`, `knowledge-base/tables` and the like). Noise from the word
"table" (HTML tables, a `tableRef` prop) is removed by hand.

| Layer | Cross-cutting files | Which (paths relative to the layer root in the first column) |
| --- | --- | --- |
| Admin, own | 120 component files, 1 facade file, 5 routes | root `admin/src/`: `components/features/tables`, `facades/tables/keys.ts`, `router.tsx:314-318` |
| Admin, elsewhere | 12, plus catalogues in 7 locales | root `admin/src/`: `router.tsx`, `router-lazy-pages.ts`, `navigation/surfaces.ts`, `navigation/tables-surfaces.ts`, `pages/TablesPage.tsx`; Docs doorways under `components/features/knowledge/`: `FileNodeViewer.tsx`, `finder/DocumentsFinder.tsx`, `finder/FinderRootColumn.tsx`, `finder/FinderTreeSidebar.tsx`, `finder/ProjectDocumentsMenuPublisher.tsx`, `spreadsheet/SpreadsheetActionBar.tsx`; chat `components/features/channels/ChatMessageSurface.tsx` |
| API, own | 8 route files, 6 service files | root `api/src/`: `routes/tables`, `services/tables` |
| API, elsewhere | 11 | root `api/src/`: `server.ts`, `routes/types.ts`, `routes/mcp-endpoint.ts`, `services/auth.ts` (`features.tables`), `mcp/tool-context.ts`, `mcp/tool-sections.ts`, `mcp/connection-teams.ts`, `mcp/tools/tables.ts`, `mcp/tools/table-transfer.ts`, `services/team-database-secret-rotation.ts`, `services/at-rest-secret-rotation.ts` |
| Worker | 12 | root `worker/src/`: `index.ts`, `worker-runtime-types.ts`, `worker-subscriptions-core.ts`, `worker-subscriptions-content-indexing.ts`, `run/tools.ts` (dispatch), `run/tool-types.ts`, `run/execute/types.ts`, `run/execute/builtin-runtime-context.ts`, `run/execute/run-tool-admission.ts` (the withheld set, `:141`, `:197`), `run/execute/run-setup-toolset.ts` (`:247`), `control/team-data-import.ts`, `control/team-data-purge-sweep.ts` |
| Packages | 12, plus 3 of the kind's own definitions and `packages/team-data` (81 source files) | root `packages/`: `schemas/src/realtime-ws.ts`, `schemas/src/realtime-ws-event-map.ts` (a new event), `schemas/src/chat-surface-wire.ts`, `schemas/src/chat-surface.ts` (a new component), `schemas/src/identity.ts:325-329` (a feature flag), `schemas/src/site-agent-routes.ts`, `schemas/src/tool-categories.ts` (a new category), `runtime/src/builtin-tools.ts` (the registry), `config/src/config-loader.ts`, `config/src/config-schema.ts`, `config/src/team-data-config.ts`, `knowledge/src/table-import-file.ts`. Own: `schemas/src/team-data.ts`, `runtime/src/builtin-table-tools.ts`, `runtime/src/builtin-table-tool-parameters.ts` |
| Scripts | 3 | root `scripts/`: `lint-navigation-surfaces.mjs`, `admin-components.mjs`, `worker-components.mjs` (manifests) |

About 47 source files outside the kind's own folders and definitions, 3 gate
manifests and 7 catalogue files had to learn that Tables exist. Four places were
not taught and still hold no reference to them: the global search facade,
`packages/schemas/src/resource-links.ts`, `admin/src/facades/alerts` and
`admin/src/navigation/family-addresses.ts`. So a person cannot search for a
table, an agent cannot `nessie_link` to one, and nothing alerts about one.

What a new kind is handed by a framework today: a route slot, a surface
registry row, a facade with keys, a feature flag in `/api/auth/me`, a tool
category, a realtime event name. What it must arrange by hand: its picker, its
card in chat, its link spelling, its search, its alert route, its saved
projection, its prewarm entry, its invalidation rules.

## 8. What this implies

1. **An entity reference needs three parts, not two**: kind, id and the scope
   the reader must already hold (team, project, space). Today a CRM record
   needs four path segments and a message four ids because scope travels in the
   address.
2. **The reference cannot be only `(kind, id)` for long.** `UserAlert`,
   `Favorite`, `DashboardGrant`, basis scopes and `CommsContactRecordLink` each
   need a qualifier (actor, authority, object type). A reference should carry an
   optional qualifier rather than grow a column per case.
3. **One kind catalogue already exists in pieces**: 16 link kinds, 24
   `PolicyResourceType` values, 10 `directory.updated` kinds, 29 alert kinds,
   about 109 audit resource strings, 45 event names, and 6 `scopeType` enums with
   different members.
   None agrees with another; the first task is to write one list and map each.
   `resource-links.ts` is the natural seed: it is small, shared by server,
   worker and admin, and already keyed by kind.
4. **Entity identity is the right cache key.** Today keys name reads (92 key
   modules, 11 excused keys, one ticket in six entries). A
   `(kind, id, revision)` record per entity with per-read projections on top
   would let one event invalidate one entity.
5. **Events could name the entity that changed.** `task.activity`,
   `board.updated`, `message.new` and `agent.updated` each invalidate whole
   families; a comment refetches a board. `(kind, id, revision)` in the frame,
   still content-free, would let each mounted read decide for itself.
6. **Realtime has three places to learn an event** (publisher, server delivery
   section, client handler) and one dead event. A catalogue row per event would
   make `agent.iteration` impossible and close the 45/44 gap.
7. **One handler should run once per tab.** Two or three copies of the same
   handler run today; an entity-keyed cache makes the handler a table lookup.
8. **Search needs one result shape, not one index.** Nine lists with three mode
   vocabularies and three copies of the rank formula cannot be ranked together. A common
   `(reference, score, passage)` result lets each kind keep its own engine.
9. **Two of nine global-search kinds are client-side filters over whole
   lists.** A server-side people and agent search is a prerequisite for a
   cross-kind result.
10. **A related-things surface has to be one component parameterised by kind,
    in the shell zone**, with each kind's row loaded on demand: the first-load
    gate forbids the shell from statically importing feature code
    (`docs/standards/admin/first-load.md:33-46`). This surface is what
    retires the per-pair components in 2.3; the entity-keyed cache of 4 is
    what retires the 24 event-branching files of 4.3.
11. **The reverse direction is the cheap half of Rule zero.** In seven of the
    twelve gaps in section 6 the rows already exist (1, 2, 5, 7, 8, 9, 12), and
    four are a link with a doorway on one side only (1, 2, 3, 7).
12. **Three boundaries limit a graph layer.** Tables are in another database
    with no SQL from outside; CRM definitions and values are DeepCRM's and may
    be referenced but not copied; a person's identity is UOA's.
13. **Tables are where team-defined types with references would be tried
    first.** They already have typed columns, agents that define them and a
    query language; they lack only a reference column kind, and the plan
    deferred exactly that.
14. **Custom fields and Tables should not stay two systems.** Seven types
    against seven kinds, project scope against team scope, GIN against no index.
15. **`docs/standards/admin/architecture.md:15-18` has to be amended in the
    same change**, or the entity layer violates the standard it implements.

## 9. Not covered, and what would confirm the rest

Not covered:

- `packages/screen-bar`, `packages/client-core` beyond its role as transport,
  `api/src/realtime/hub.ts` internals (locking, replay), the workflow designer
  and validator, the spreadsheet engine, the finance facades (44 routes, 10 of
  the 33 search boxes).
- The native shells: 0 files under `mobile/src`, `interface` and `gateway/src`
  name a catalogued event, so they consume none directly, but I did not read
  how the native stack maps an entity address.
- I opened 15 of 36 pickers, and none of the 33 section search boxes beyond
  counting their files.

UNCONFIRMED, and what would settle it:

| Claim | Confirm by |
| --- | --- |
| Request counts in 4.5 are floors | one headless run per screen with the network log, on this revision |
| How each of the 33 section search boxes matches (in the browser or on the server) | read each |
| CRM record picker's matching method | read DeepCRM's directory query |
| Mailbox search is executed by the provider | read `GET /api/mail/inbox/threads` |
| Whether document search covers file and spreadsheet pages | read the indexing job |
| Whether agents can list a ticket's linked documents or a document's backlinks | read `kb_*` and `ticket_*` tool bodies |
| Whether the agent Activity tab lists what a run read | read the tab |
| The 21 picker files I did not open | read each |

## Verification (2026-12-10)

An independent pass re-read this report against the code, the standards and the cited sources. About 165 claims checked: about 150 confirmed, 2 wrong, 14 imprecise. All 274 citations resolve, and nearly every count in section 0 reproduced exactly.

- Line 21: there are about 610 distinct GET `/api` path literals, not 666. The 1,233 total is right.
- Line 23: GET sub-resources of one agent, page and executor are 45, 24 and 13.
- Lines 29, 412: 561 and 69 count only calls on a `queryClient.` receiver. All call sites: 852 `invalidateQueries` in 242 files and 169 `setQueryData` in 82 files.
- Line 69: the CRM field type enum has 18 values, of which `reference` is one of the 17 writable.
- Lines 130, 535: wrong as stated. `UserAlert` and `Attachment` each have both a `messageId` and a `taskId` column, and `CommsConversationTicket` links messages to a task. What holds is narrower: no link table connects a chat card's message to the ticket it presents.
- Line 186: `canAccessAttachment` is about 139 lines inside a 442-line file.
- Line 251: there are four MCP search tools; `nessie_sheet_find` was missed.
- Line 369: `useEventStream` is called 14 times across 12 files.
- Lines 419–420: the 24 files that branch on an event were not reproducible, and one is a comment-only match; 36 admin files name an event.
- Line 421: the agents realtime handler imports 12 other facades' key modules.
- Lines 459–466: the request counts are floors read from code; a mirrored ticket adds a thirteenth read.
- Line 504: `GET /api/users/:userId/directory` returns one person by id for installs with no identity provider (`api/src/routes/user-directory.ts:12`).
- Line 521: wrong. A calendar event has a hover card (`admin/src/components/features/team-calendar/EventCards.tsx:46-62`), and a document's note highlights open a card on mouse-over.
- Section 1.1: the `TaskType` column is `icon`, not `mark`.
- Section 7: "about 47" is a lower bound that could not be reproduced. The merge touched 611 files, about 70 of them outside the feature's own folders; the mobile tab files and two admin navigation files are missing from the table.
