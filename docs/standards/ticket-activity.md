# Ticket activity

**Scope:** Shared ticket writes (comments, files, inline images, labels, doc links, Checklists, Evals, search, realtime) across REST, MCP, worker builtins.
**Gate:** `test:related` (`@nessie/api`), `test:checklists` (`@nessie/team-admin`, `@nessie/runtime`, `@nessie/worker`, `@nessie/api`, `@nessie/admin`, `--concurrency=1`, migrated `DATABASE_URL`), `test:e2e:task-dialog` (`checklist-run.mjs`, `evals-run.mjs`).

Every write is **one function in `@nessie/team-admin`** (`task-access.ts`, `task-labels.ts`, `task-comments.ts`, `task-attachments.ts`, `task-activity-realtime.ts`). REST (`api/src/routes/task-activity-gate.ts` → `sendTaskActivityError`), MCP, and worker builtins build a `TaskActor` and call it; none decides refusals alone.

## Editing a ticket on the web

The save line covers every outstanding edit. Blurring an unchanged title sends
nothing. Saving another field leaves Retry available for the failed edit. A
successful update, assignment or move clears only the fields it accepted.
Retry uses the current text and skips changes that already succeeded.
The task dialog's `edit-recovery.mjs` checks this at desktop and phone widths.

## Saved custom fields

Retiring a choice leaves its label readable on tickets that already carry it. The single-choice field keeps the current value until it is cleared or replaced. A retired choice cannot be picked again. The web dialog covers both changes in `epics.html?scenario=retired-choice`.

## Internal document and folder links

- Opening/listing ticket Documents never provisions spaces/folders ([folder audit](../testing/automatic-document-folders.md)). New notes/spreadsheets/uploads file in project Documents space w/ ticket link; existing ticket folders stay readable.
- Dialog links existing internal docs/folders via shared picker (readable project docs, general knowledge, direct shares in selected team). One source links many tickets; unlinking never deletes/archives source.
- `@nessie/team-admin` task-document-links checks person + board project audience (creator/org role/personal shares/other projects ≠ board access). Lists recheck access + retained-version provenance incl. descendants; inaccessible returns unavailable w/o title.
- Person-only source warns before copying to project Documents root (new audience; updates/history don't follow). Cancel creates nothing. Confirm uses acknowledged transfer API (folders keep contents, files independent bytes, spreadsheets fresh head); binds roots to ticket (incl. queued), rechecks project under lock, enforces provenance.
- `POST /api/v1/knowledge/tasks/:taskId/pages`: `kind: document | spreadsheet` (default `document`). Copy dest carries `taskId` + `parentPageId: null` (ticket project's canonical Documents space only).
- **Linked tickets (reverse view):** Shared `RelatedPanel` (group `document.tickets`, `GET /api/v1/messaging/related`), opens via `useOpenRoute`. `readDocumentLinkedTicketRows` enforces ticket-side read (all retained versions; published-only gets none), `personReadableTaskWhere`, and board audience (once/project) pre-order/limit (no count).
- Newest link first over `task_document_links(page_id)` w/ viewer-bound cursor; knowledge `view` policy first (missing/denied/other-team → 404). Uses `ticketCardOf`; wikilinks separate ("Linked from"). Gate: `test:related` (`api/test/task-document-links-tickets.test.ts`; [Related sweep](../plans/2026-12-09-nessie-ontology/step3-related-sweep.md)).
- REST: `GET/POST /api/v1/knowledge/tasks/:taskId/links`, `DELETE …/links/:pageId` (disclosure + knowledge policy; writes need project modify, read-only Knowledge suffices; audits + `task.activity`).
- Agents: `nessie_task_document_link_add` (`boards_write`+`documents_read`) shares service w/ `ticket_document_link_add`. Paired/PA return `copy_required`; project chat refuses w/o preparing copy or confirming existence. App-only removal.

## Access: one predicate

- `findAccessibleTask` / `isTaskAccessibleToUser` (`task-access.ts`): sole access check in selected team (`taskInTeamWhere`, [team-model.md](team-model.md)): `listAccessibleProjectIds` (all team projects for owner/admin), projectless team work, owned/assigned tasks. Soft-deleted project = gone for admins; non-UUID (`isUuid`) = nothing; missing/denied/other-team → `NOT_FOUND`. Route gate also calls `getTask` (404 on unreadable run-derived).
- `TaskActor.userId` = always a person (reach + uploads); `agentId` set only when agent writes as itself (`taskEventBy` → `by` or `agent:<id>` unattended). Absent `origin` = `system`.

## History and authorship

Server-stamped `origin` + `by` (`taskEventAuthorship`, `TaskEventOriginSchema` in `@nessie/schemas`):

| `origin` | Source |
| --- | --- |
| `session` | Verified human session (`request.authenticatedWith` → `taskEventOriginFor`, `api/src/lib/task-event-origin.ts`). |
| `token { keyId }` | Agent access credential (MCP `taskEventOrigin`) or voice credential. |
| `agent { agentId, runId }` | Worker ticket tools (`ticketEventAuthorFor`); `by` = requester or `agent:<id>`. `ticket.work` uses `AgentTaskActor` (`userId: null`, `agentBoundProjectWhere`, no upload links). |
| `source { boardSourceId }` | Inbound source (`sourceEventAuthorship`, `board-source-apply-events.ts`, `by: source:<id>`). |
| `system` | Anything else / omitted. |

- `column_entered { fromColumnId, toColumnId }` (`recordColumnEntered`): every column change incl. same-category (no reorder event); settles work in tx (`applyTicketWorkColumnEntry`, `applyTicketWorkLeftBoard`) under `lockTicketForWork`.
- `priority_changed { from, to }` (real change only); `created` (`boardId`, `columnId`, `typeId`, `parentTaskId`; sources too); `detail_edited` (`detailSha256`, `taskDetailSha256`, no text).
- History-only (not in `TICKET_TRIGGER_EVENT_TYPES`): `type_changed`, `type_rehomed`, `parent_changed` (`reason: 'moved_board'`), `dependencies_changed`, `status_changed`, attachment/checklist/eval events, `TICKET_WORK_ACTIVITY_EVENT_TYPES` (`work_started`, `work_paused`, `work_resumed`, `work_ended`, `TicketWorkActivityPayloadSchema`, `system`, `causeEventId`).
- `recordTaskEvent` (`task-event-dispatch.ts`) writes event + enqueues `trigger.ticket.dispatch` in same tx for `TICKET_TRIGGER_EVENT_TYPES` (`created`, `column_entered`, `comment_added`, `detail_edited`, `priority_changed`, `labels_changed`, `assigned`, `unassigned`) when project has enabled `ticket_changed` trigger (`project-task-attention.ts` pattern).
- Auto-assign pickup emits `assigned` (`system`, `assign_on_pickup`) instead of mover's `moved_to_in_progress`.

## Files

- Bytes enter via `POST /api/v1/knowledge/uploads` only (25 MiB, secret scan, thumbnail, uploader-only until linked); leave via `FileService.delete` ([file-storage.md](file-storage.md)). No ticket multipart route.
- Link doors (`linkUploadsToTask`): `POST /api/v1/tasks`, `PATCH /api/v1/tasks/:taskId` (`attachmentIds`), `POST …/attachments`, `POST …/comments` (sets `taskCommentId`). Links actor's own unlinked uploads only (no `messageId`/`knowledgePageId`/`emailMessageId`/`taskId`/`taskCommentId`); skips others; emits `attachment_added`.
- Agents: `nessie_task_attachment_add` (base64 ≤10 MiB, secret scan, deletes file if link fails via `linkTaskAttachments`); `ticket_attachment_add` (prior `attachment_upload`). Clients-convo tickets copy via `FileService.copy` then `createHumanTask` links (`commsMessageId` stays on original; [clients-conversation-tickets.md](clients-conversation-tickets.md)).
- `canAccessAttachment` (`packages/dashboard/src/services/attachment-access.ts`) `Attachment.taskId` arm (after `messageId`/`emailMessageId`, before knowledge denial & uploader fallback) matches `isTaskAccessibleToUser` (covers comment files). `DELETE /api/attachments/:id` refuses linked files.
- Remove (`DELETE /api/v1/tasks/:taskId/attachments/:attachmentId`, opt. `reason` → `removeTaskAttachment`): any reader marks `removedAt`/`removedByUserId`/`removedByAgentId` (`attachmentRemover`)/`removedReason` (`normalizeRemovalReason`); emits `attachment_removed`. Bytes kept & downloadable; no restore; paperclip counts live only. 2nd remove → `ATTACHMENT_ALREADY_REMOVED`; provider copy → `ATTACHMENT_NOT_REMOVABLE`. `deleteTaskComment` marks its files removed (`COMMENT_REMOVAL_REASON`, keeps prior remover).

## Inline-image URL form and Markdown

- Exact format: `![alt](/api/attachments/<id>)` (`INLINE_ATTACHMENT_PATH`, `inlineAttachmentPath` in `@nessie/schemas`). No `nessie://`, data URIs, or unauthed routes; admin uses authed blob hook. `inlineAttachmentIds` (skips fenced/inline code) marks rows `inline`.
- New ticket Description owns image input (web paste/drop/toolbar waits for uploads; iOS previews below text, uploads on Create, links IDs).
- `Task.detail` + comments store Markdown (no HTML leaves browser). Description: 1-line excerpt → Tiptap + `@tiptap/markdown` (auto-save idle/Done). Comments: compact plain textarea, rendered post-post.
- Comment **Attach**: document (task Knowledge upload, progress + retry) or attachment (staged `/api/v1/knowledge/uploads`, linked on Post; failed post keeps draft; failed upload blocks Post; scoped draft stores metadata only).
- Write-back: `rewriteForProvider` (provider files → provider URL; Nessie images → absolute URL when `appOrigin` known, still needs sign-in).

## Comments belong to their author

- Author-only edit/delete (`isTaskCommentAuthor`, `softDeleteMessage` rule; no admin override): `authorAgentId === actor.agentId` if set, else `authorUserId === actor.userId`. Soft delete blanks body, sets `deletedAt`; emits `comment_added`/`comment_edited`/`comment_deleted`.
- Dialog/MCP/PA write as person; shared agent writes as itself (`ticketActorFor`, `by` = requester).
- Imported comments keep `externalAuthorExternalId`/`externalAuthorDisplay` unless `BoardSourceIdentityLink` resolves (drops display name, `remoteAssigneeDisplay`; never creates `User`). Orphan-author Nessie comments omitted.

## Labels

- `TaskLabel` board-scoped (`boardId`, pinned `projectId` composite FK), unique by `normalizeLabelName`, hex colour. `sourceId`/`externalId` = source-owned; neither = Nessie-only.
- Home board = `resolveTaskHomeBoard` (`Task.boardId ??` default; `resolveHomeBoardId` in admin). Off-board → `LABEL_NOT_ON_BOARD`. UI: Board → Settings → Labels (`?section=labels` redirects).
- Move board runs `rehomeTaskLabels` in tx (matches normalized name, or `(sourceId, externalId)`; creates if missing; `labels_rehomed`). Delete board runs `rehomeBoardLabels` to fallback first.
- `syncTaskSourceLabels` (`native:labels`) replaces source-owned subset only; `upsertSourceLabels` adopts same-named Nessie-only labels, skips other source's names, keeps old name on rename collision (updates colour).
- `setTaskLabels`/`planTaskLabels`: Nessie-only local; source-owned written upstream via `BoardSourceWriteBack` (`read_only` → `SOURCE_READ_ONLY`; wrong source → `LABEL_NOT_IN_TASK_SOURCE`). `updateProjectTask` runs same plan. Local rename/recolour sets `external: true`, overwritten next sync.

## Import and provider files

- Import only issue-audience comments. Jira `visibility` or `jsdPublic === false` flagged `restricted` (`isRestrictedJiraComment`), body dropped, skipped in `applyInboundComments`. Upsert by `(sourceId, externalId)` when upstream `updatedAt` newer (keeps upstream `createdAt`); deleted-in-Nessie stays deleted; upstream delete via webhook only (`removeInboundComments`).
- Provider assets (`assetHosts` + opt. `isAssetUrl`, `fetchAsset`, `https:` only, `inlineAssetUrls` in `packages/board-sources/src/inline-assets.ts`): GitHub `user-images.githubusercontent.com` + `github.com/user-attachments/…`; Trello `/1/cards/…/attachments/…/download/`; Linear `uploads.linear.app`; Jira `api.atlassian.com`.
- `sourceFetchStream` (`packages/board-sources/src/http.ts`): SSRF-vetted, no credentialed redirects (manual cred-free hop to declared hosts), identity encoding, streaming 25 MiB cap (`SOURCE_ASSET_LIMIT_BYTES`).
- `fetchPendingAssets`: ≤20 files/job via `FileService.store` (uploader `null`, connection owner). 3rd fail/gone/>cap → `failed`, keeps provider URL. Links recorded as `link`, never fetched; upstream removal keeps stored copy.

## Comment write-back

- On a Linear publication card, review the frozen comment and each copied screenshot before approval. A failed request or unreadable image keeps approval disabled. Retry reads the protected preview again without resolving the card. Web object URLs belong to that preview only and are revoked on close. iOS reloads the draft and pictures. Android retries from the attachment viewer.
- Show the delivery result on the card whether or not the person can still read the preview. A confirmed post takes precedence over an older uncertain preview. If the local copy failed, direct the reader to Linear. Approval alone never confirms delivery.
- The preview's `expiresAt` is the earlier of the approval and the frozen publication deadlines. Hide the comment and screenshots at that point, even if the approval still awaits a decision. Check the deadline again when Approve is pressed. Retry a transient preview read without submitting a decision. After a denial, mismatched file or expired preview, keep Approve off.
- Single builder: `createTaskCommentWriteBackFromSource` (`board-source-writeback.ts`), shared by `api/src/services/task-comments.ts` and `ticket-comments.ts`.
- Calls provider **before** local tx; upserts echo w/ `externalId`. New comment on `read_only`/unmirrored/unsupported stays local (`propagated: false`). Edit/delete imported: `read_only` → `SOURCE_READ_ONLY`; unsupported → `COMMENT_NOT_WRITABLE`. No file write-back in v1.

## Realtime is content-free

- `task.activity { taskId, projectId, changes? }` (`publishTaskActivity`; `changes`: `comments`/`files`/`checklist`/`evals`/`documents`/`grouping`): `admin/src/facades/tasks/activity-realtime.ts` refreshes ticket for those parts, lists only for `comments`/`files`/`evals`/`grouping`. Projectless emits none.
- `task.updated` on task routes (incl. create) + `nessie_task_create`/`ticket_create`. `board.updated { projectId }` (`publishProjectBoardUpdated`) on label/type/board CRUD, reorder, Archive done.
- IDs-only on `teamScope` (run-scoped `task.updated` on run channel); refetch checks entitlement ([inert notifications](horizontal-scaling/storage-and-realtime.md)). `WsEventNameSchema`/`WsEventSchema`/`WsEventMap` tested in `realtime.test.ts`.

## Agent surface parity

| Surface | Tools | Gate / category |
| --- | --- | --- |
| MCP (`POST /mcp`, `api/src/mcp/tools/`) | `nessie_task_comment_{list,add,update,delete}`, `nessie_task_attachment_{list,add,get,remove}`, `nessie_label_{list,create,update,delete}`, `nessie_task_type_{list,create,update,delete}`, `labelIds`/`typeId`/`parentTaskId` on `nessie_task_create`/`nessie_task_update`, `types`/`epics` on `nessie_board_get`, `parent`/`progress`/`documents` on `nessie_task_get` (`listTaskDocumentLinks`), `nessie_task_search` | `boards_read`/`boards_write` (`documents` + `documents_read`); no MCP category ([tool-categories.md](tool-categories.md)). |
| PA (`builtin-ticket-tools.ts`, `pa-tools/ticket-*.ts`) | `ticket_labels_read`, `ticket_label_create`, `ticket_comment_{list,add,update,delete}`, `ticket_attachment_{list,add,remove}`, `ticket_document_link_add`, `ticket_move`, `labelIds`/`typeId`/`parentTicketId` on `ticket_{create,update}`, `typeId`/`isEpic`/`parentTicketId` on `ticket_search`, epic/children and linked pull requests (open, merged or closed) on `ticket_read`, types on board reads | `personalAssistantOnly`; `category: 'projects'`. |
| Peer (`PEER_PROJECT_TOOL_IDS`, `run-tool-admission.ts`) | `ticket_labels_read`, `ticket_label_create`, `ticket_comment_list`, `ticket_comment_add`, `ticket_attachment_list`, `ticket_attachment_add`, project-only `ticket_search`, `ticket_document_link_add`, readable doc IDs on `ticket_read` | Shared agent w/ grant; `category: 'projects'`. |

- Label rename/recolour/delete + type admin are MCP-only among agents. Peer/`ticket.work` set type/epic via `ticket_update`. Worker reads call `recordProjectRead`; writes enforce `assertProjectWriteDestination` ([requester authority](disclosure-boundaries/requester-authority.md)).
- **Search:** `packages/team-admin/src/ticket-search-match.ts` matches non-deleted comments + text/number/choice-label fields (never person fields) in `simple` config w/ viewer projects, live project, non-archived (unless asked), search-safe rule (excluded emits no passages). Shared by `GET /api/v1/messaging/search` (`ticket-search-generator.ts`, `hybrid`), `searchProjectTasks`, `ticket_search`, `nessie_task_search`, `GET /api/v1/tasks/search`.

## Task-owned Checklist

- `TaskChecklist`/`TaskChecklistStep` independent of private `AgentTodo`/`AgentTodoTemplate`. Legacy template columns nullable provenance only (never read/written; drop later).
- `getTaskChecklist`/`writeTaskChecklist` (`@nessie/team-admin`): `findAccessibleTask`, lock task, mutate + `checklist_updated` in 1 tx (never starts work). Create refuses existing; reorder names every key once; edit preserves omitted fields; stable step keys/ids.
- The checklist inherits the ticket's editable state at every doorway. A failed read offers Retry in the tab. A failed creation keeps the title and shows the reason beside the form. Blank titles stay local without a success message. The web queue acknowledges each accepted edit before sending the next one, so Retry only repeats outstanding changes.
- Web checklists and evals share `useTicketItemWrites`. Keep refused text available across unrelated saves while the row exists and the text still matches. A new action retires earlier button commands. Retry for a new step uses the current title.
- Doors: REST `GET/POST/PATCH /api/v1/tasks/:taskId/checklist` (`createTaskActivityGate`); MCP `nessie_task_checklist_read` (`boards_read`) / `_write` (`boards_write`); worker inherits via `ticketChecklistPolicyValue` ("Included with ticket access"; `resolveTicketMember`/`ticketActorFor` + `assertProjectWriteDestination`). All emit `task.activity`.
- Gate: `pnpm exec turbo run test:checklists --filter=@nessie/team-admin --filter=@nessie/runtime --filter=@nessie/worker --filter=@nessie/api --filter=@nessie/admin --concurrency=1` + `checklist-run.mjs`.

## Ticket evals

- On the web, Done closes the row editor. A link change stays in the ticket editor until the stored links match. A refused change keeps Retry after a successful tick. Reopening the editor restores the link fields. A blank new row alone sends no update.
- A failed read offers Retry in the ticket. On the web, Add and Enter share a single pending submission. The title and verification method stay together across list changes and refusals. Retry uses the visible form. A separate page-tool addition leaves the form alone.
- Max 100/ticket, ≤10 links each; informational only (never gate Done). `TaskEval` cascades w/ ticket, read-only on archived board/project.
- `writeTaskEvals`: `findAccessibleTask`, lock + recheck, 1 action (`add`/`update`/`reorder`/`remove`), `evals_updated` (`by`, origin, action, `evalId`, tick; re-tick keeps first `checkedAt`; never starts work), emits `task.activity`.
- `isTaskEvalLinkUrl`: single-`/` Nessie path or `http(s)` only (refuses `//host`, `/\host`, other schemes). Opens via `MessageLink`; *Link a document* (`KnowledgeDocumentPicker`) stores `knowledgeDocumentPath('/knowledge-base', spaceId, [pageId])` w/ empty label (`useKnowledgePage` or `"Document"`; grants no access).
- `evalProgress` (`{ total, checked } | null`) from `projectTaskInclude`; shown by `TicketPriorityGlyph` (6 pt) + `ticket_read`/`ticket_list`.
- Doors: REST `GET/PATCH /api/v1/tasks/:taskId/evals` (`createTaskActivityGate`; `GET` via `readTaskEvals`); MCP `nessie_task_evals_read` (`boards_read`) / `_write` (`boards_write`, `remove` = delete effect); builtins `ticket_evals_read`/`_update` (`ticketInheritedToolPolicyValue`; `ticket.work`, peer, sponsored research; writes check `assertProjectWriteDestination`); page tools `ticket_evals_inspect`, `ticket_eval_set_checked`, `ticket_eval_add`. Skill: `project-management`.
- Tests: `task-evals.test.ts`, `task-eval-routes.test.ts`, `mcp-task-evals.test.ts`, `db/ticket-evals.test.ts` (in `test:checklists`), `test:e2e:task-dialog` (`evals-run.mjs`).
