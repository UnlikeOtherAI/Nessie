# Ticket activity — comments, files, labels and the Markdown description

Authoritative standard. `AGENTS.md` → "Architecture" carries the one-line
summary and points here; **this file is the rule.** The design and its
rejected alternatives are in
[docs/plans/2026-09-21-ticket-comments-attachments-labels/overview.md](../plans/2026-09-21-ticket-comments-attachments-labels/overview.md);
where that plan and the code differ, the code and this file win.

Every write below is **one function in `@nessie/team-admin`**
(`task-access.ts`, `task-labels.ts`, `task-comments.ts`, `task-attachments.ts`,
`task-activity-realtime.ts`). The REST route, the MCP tool and the worker
builtin each build a `TaskActor` and call that function; none of them decides a
refusal. A route maps the typed result to a status
(`api/src/routes/task-activity-gate.ts` → `sendTaskActivityError`), a tool
turns it into words. A fourth surface that re-implements a check is the bug
this layout exists to prevent.

## Internal document and folder links

Opening or listing a ticket's Documents never provisions a space or folder.
New notes, spreadsheets and uploads are filed directly in the project's
Documents space with their ticket association. Existing ticket folders and their
contents remain readable; no per-ticket container is created automatically.
Folder links remain explicit and use the same access checks as document links.
See the [automatic folder audit](../testing/automatic-document-folders.md).

The ticket dialog's Documents section owns links to existing internal documents
and folders. Its Link document or folder action opens the shared document picker,
including readable project documents, general knowledge and direct page shares
inside the selected team. Links are separate from ownership: one source can appear
on several tickets, and removing a link never archives or deletes its source.
Linked rows open the shared Documents view through its stable item route.

The shared `@nessie/team-admin` task-document-links service checks both the person
and the board's project audience. The person's creator privileges, organisation
role, personal shares and access to other projects never become board access.
Every list rechecks source access and retained-version provenance, including new
folder descendants. An inaccessible source returns an unavailable link without
its title. A link does not grant document access.

When only the person can read the source, the action asks before making a copy
in the ticket's project Documents space. The warning names the new audience and
explains that future updates and original history do not follow. Cancelling adds
nothing. Confirming uses the existing acknowledged transfer API: folders retain
their contents, files get independent bytes, and spreadsheets get a fresh editable
head containing their current cells. Preparing the warning creates no folder.
Confirmed copies target the project Documents root and explicitly bind their
copied roots to the ticket, including queued copies. The transfer rechecks the
ticket's project under a row lock. Provenance restrictions still apply; copying
cannot release material the destination is forbidden to receive.

`POST /api/v1/knowledge/tasks/:taskId/pages` accepts `kind: document | spreadsheet`
(default `document`), and creates either at the project Documents root.
Ticket copy destinations carry `taskId` with `parentPageId: null`; the transfer
accepts that binding only for copies into the ticket project’s canonical Documents space.

The same links are read from the document: an open document lists the tickets
that link it under **Linked tickets**, drawn by the shared `RelatedPanel` (group
`document.tickets`, `GET /api/v1/messaging/related`) and not by a panel of its own. Each row
opens the ticket on its board through `useOpenRoute`, so Back returns to the
document. `readDocumentLinkedTicketRows` in the ticket–document owner applies
every rule above in this direction: the person must read the page as the ticket
side requires (including every retained version, so a published-only reader gets
nothing), each ticket must pass `findAccessibleTask`'s predicate
(`personReadableTaskWhere`) inside the selected team, and the ticket's board
audience must read the page and its current folder descendants. The board rule is
asked once per project and every rule is decided before ordering and the page
limit, so a ticket the person cannot open is omitted, never counted, and the
read's extra row exists only for another readable ticket. There is no count
anywhere. Rows are newest link first over the page-leading
`task_document_links(page_id)` index, with a link-time-and-ticket position that
the service seals into a viewer-bound continuation. The route asks the knowledge
`view` policy before any lookup and answers a missing, unreadable, policy-denied
or another team's page with the same 404. The cards are the one ticket card
(`ticketCardOf`), and the pages that link a page by wikilink stay a separate
list ("Linked from"). The focused gate is `test:related`
(`api/test/task-document-links-tickets.test.ts` and the Related suites); see
[the Related sweep](../plans/2026-12-09-nessie-ontology/step3-related-sweep.md).

REST: `GET/POST /api/v1/knowledge/tasks/:taskId/links` and
`DELETE /api/v1/knowledge/tasks/:taskId/links/:pageId`. These routes use the
normal ticket disclosure gate, knowledge policy and shared service. Writes also
require project modification access; read-only Knowledge access is sufficient
because linking does not edit the source. Audit events record the link change and the
content-free `task.activity` event refreshes open tickets.

[Paired agents](paired-agents.md#the-tools) use `nessie_task_document_link_add`
with `boards_write` and `documents_read`. It shares the command and access checks
with `ticket_document_link_add`. Paired agents and the Personal Assistant return
`copy_required` for a person to handle. Project chat refuses without preparing
a copy or confirming the page exists. Only the app offers link removal.

## Access: one predicate, asked everywhere

- **`findAccessibleTask` / `isTaskAccessibleToUser` (`task-access.ts`) is the
  only answer to "may this actor touch this ticket".** It is `getTask`'s
  visibility rule lifted into the shared package, inside the selected team
  (`taskInTeamWhere`, docs/standards/team-model.md): the viewer's accessible
  projects (`listAccessibleProjectIds`, every project of the team for an
  organisation owner/admin), projectless work of the team, and whatever the
  viewer owns or is assigned in it; a task whose project is soft-deleted is
  gone for admins too, and another team's ticket answers as a missing one. A path id that
  is not a UUID names nothing (`isUuid`) rather than reaching a `uuid` cast.
  "No such task" and "not yours" are the same `NOT_FOUND`, so an id never
  confirms a ticket exists. The route gate additionally runs `getTask` itself
  so a run-derived ticket the viewer may not read is a 404 before the shared
  function is reached; the shared function asks again because MCP and the
  worker reach it without that gate.
- **`TaskActor.userId` is always a person** — the signed-in member, the person
  a Personal Assistant acts for, or the person who asked a shared agent. It is
  whose reach is checked and whose uploads may be linked. `agentId` is set only
  when an agent writes *as itself*; `taskEventBy` then records the person
  (`by`), or `agent:<id>` for a run with no person behind it (`unattended`).
  `origin` is the door the write came through (below); absent, it is
  `system`.

## History: who changed a ticket, and through which door

A ticket trigger decides from a `TaskEvent` alone whether a change may start
or steer an agent's work ([ticket work](ticket-work.md)), so the events it
reads say who made the change and how the call was authenticated.

- **Every event an actor writes carries `by` and `origin`**
  (`taskEventAuthorship`, `task-access.ts`). `origin` is the allowlist
  `TaskEventOriginSchema` (`@nessie/schemas`), stamped by the layer that
  authenticated the call, never by the caller:
  - `session`: the global auth hook verified a person's own session token and
    set `request.authenticatedWith`; `taskEventOriginFor`
    (`api/src/lib/task-event-origin.ts`) reads it for the task routes and the
    comment, attachment and label routes' `TaskActor`.
  - `token { keyId }`: an agent access credential (the MCP surface, which the
    endpoint hands its tools as `taskEventOrigin`) or a voice credential,
    naming that credential.
  - `agent { agentId, runId }`: the worker's ticket tools
    (`ticketEventAuthorFor`). A Personal Assistant's or a shared agent's write
    is an agent's even when a person asked for it; `by` still names that
    person, and names `agent:<id>` only when no person is behind the run. A
    `ticket.work` run has none: its tools write through an `AgentTaskActor`
    (`task-access.ts`, `userId: null`), whose reach is the agent's live
    binding to a channel of the project (`agentBoundProjectWhere`) rather than
    a member's entitlement, which links no uploads, and whose events and
    comments are the agent's ([ticket work](ticket-work.md)).
  - `source { boardSourceId }`: an inbound board-source change
    (`sourceEventAuthorship`, `board-source-apply-events.ts`), with
    `by: source:<id>`.
  - `system`: anything else, including a writer that named no origin.
- **`column_entered { fromColumnId, toColumnId }` is written on every column
  change** (`recordColumnEntered`), a move between two columns of the same
  category included, which changes no status and so writes no
  `status_changed`. A drag or `ticket_move` writes it; so do a status
  transition and an inbound source status change, on the ticket's home board.
  A reorder within one column writes nothing.
- **`priority_changed { from, to }`** is written when `updateProjectTask`
  changes the priority, and not when it is set to what it already was.
- **`created` names where the ticket landed** (`boardId`, `columnId`, its home
  board's placement when it was written, and the `typeId` and `parentTaskId`
  it was given), and a ticket a board source creates now writes one too, as the
  source's.
- **A ticket's type writes history, never work.** `type_changed { from, to }`
  (type ids, null for no type) is written when `updateProjectTask` changes the
  type, and not when it is set to what it already was; `type_rehomed
  { fromBoardId, toBoardId, from, to }` when a move to another board re-points
  it. Neither is in `TICKET_TRIGGER_EVENT_TYPES`
  ([ticket types](ticket-types-and-epics.md)).
- **So does a ticket's epic.** `parent_changed { from, to, reason? }` (epic
  ids, null for no epic) is written by every change of a ticket's epic and
  never for a non-change; `reason: 'moved_board'` marks a ticket that left its
  epic because it moved to another board. It is history only, not in
  `TICKET_TRIGGER_EVENT_TYPES` ([ticket types and epics](ticket-types-and-epics.md)
  → "The hierarchy").
- **So does what a ticket waits for.** `dependencies_changed { added, removed }`
  (ticket ids) is written by every change that adds or removes one. It is
  history only, and its line names no other ticket
  ([dependencies](ticket-numbers-and-dependencies.md#dependencies)).
- **The event and its dispatch job are one transaction.** `recordTaskEvent`
  (`task-event-dispatch.ts`) writes the event and, for the types a ticket
  trigger acts on (`TICKET_TRIGGER_EVENT_TYPES`: `created`, `column_entered`,
  `comment_added`, `detail_edited`, `priority_changed`, `labels_changed`,
  `assigned`, `unassigned`), enqueues `trigger.ticket.dispatch` in the same
  transaction when the ticket's project has an enabled `ticket_changed`
  trigger — the way `project-task-attention.ts` enqueues its alert. A
  rolled-back write leaves neither behind. `status_changed`, attachment and
  checklist events are history only.
- **A column change also settles the ticket's agent work, in the same
  transaction.** `recordColumnEntered` ends a live work record in an end
  column or parks it in a review column (`applyTicketWorkColumnEntry`), and a
  change that leaves the ticket in no column — archived — ends it
  (`applyTicketWorkLeftBoard`), so every door that moves a ticket tears its
  work down alike — the trigger's own agent included — each under the
  ticket's work lock (`lockTicketForWork`).
- **`detail_edited` records the new description's hash** (`detailSha256`,
  `taskDetailSha256`), never the text, so a wake can tell whether the ticket
  still says what that author wrote.
- **The work an agent does on a ticket is history too**: `work_started`,
  `work_paused`, `work_resumed` and `work_ended`
  (`TICKET_WORK_ACTIVITY_EVENT_TYPES`, `TicketWorkActivityPayloadSchema`),
  each with `system` origin, the work record, its status and reason, `by`
  naming whoever caused it and `causeEventId` for the move that did. They
  are not dispatched; the ticket dialog's work chip lists them.
- **An unassigned ticket a person starts an agent's work on goes to that
  agent.** A qualifying move, status transition or create into a start-work
  column of a trigger that assigns on pickup writes an `assigned` event of
  `system` origin with reason `assign_on_pickup` instead of the mover's
  `moved_to_in_progress` ([ticket work](ticket-work.md) → "The work record,
  its thread, and what every wake says").

## Files: one upload door, several link doors

- **Bytes enter only through `POST /api/v1/knowledge/uploads`** (25 MiB, secret scan,
  thumbnail job, readable by the uploader alone until linked) and leave only
  through `FileService.delete` — the [file-storage](file-storage.md)
  chokepoint. There is no ticket multipart route. Tickets **link** uploads:
  `POST /api/v1/tasks` and `PATCH /api/v1/tasks/:taskId` (`attachmentIds`),
  `POST /api/v1/tasks/:taskId/attachments`, and `POST /api/v1/tasks/:taskId/comments`
  (which sets `taskCommentId` too). All four go through `linkUploadsToTask`,
  which links **only the actor's own still-unlinked uploads** (no `messageId`,
  `knowledgePageId`, `emailMessageId`, `taskId` or `taskCommentId`) and
  returns the ids that actually linked; anything else is skipped silently, as
  the message composer's link does. Each link writes one `attachment_added`
  `TaskEvent`.
- The two agent callers store and then link through the same door:
  `nessie_task_attachment_add` stores base64 (≤ 10 MiB, the upload route's
  secret scan) and calls `linkTaskAttachments`, deleting the stored file if the
  link does not take; `ticket_attachment_add` links a file the run already
  uploaded with `attachment_upload`. The only other writer of
  `Attachment.taskId` is the sync's provider-file store (below).
- A ticket created from a Clients conversation takes that conversation's files
  by **copy, then link**: `FileService.copy` stores each ticked file as the
  person's own unlinked upload and `createHumanTask` links it like any other.
  The conversation's file keeps its `commsMessageId` readers; the copy answers
  to the ticket's. See [Clients conversation tickets](clients-conversation-tickets.md).
- **`Attachment.taskId` / `taskCommentId` are app-enforced, like `messageId`.**
  `canAccessAttachment` (`packages/dashboard/src/services/attachment-access.ts`) has a `taskId` arm,
  after `messageId` and `emailMessageId` and before the knowledge-page denial
  and the uploader fallback: a ticket's file is readable by exactly whoever
  `isTaskAccessibleToUser` admits — nobody else, the uploader included once
  they lose the ticket. Comment files carry `taskId` too, so the one arm covers
  them. `DELETE /api/attachments/:id` (discard my unused upload) keeps refusing
  a linked file; a ticket's file is removed through
  `DELETE /api/v1/tasks/:taskId/attachments/:attachmentId` (optional `reason` in
  the body), the door that marks, audits and publishes.
- **Removing a file is a mark, not a delete, and anyone who can see the
  ticket may do it** (`removeTaskAttachment`). The row keeps its bytes and
  gains `removedAt`, the remover (`removedByUserId`, or `removedByAgentId`
  alone for an unattended agent run — `attachmentRemover`) and an optional
  `removedReason` (`normalizeRemovalReason`: trimmed, capped, null when
  empty); one `attachment_removed` `TaskEvent` is written. A removed file stays
  in the Attachments list in its place — the dialog shows who uploaded it, who
  removed it, when and why — and **still downloads** through the same `taskId`
  arm. There is **no restore door**; the row keeps everything one would need.
  A second removal is `ATTACHMENT_ALREADY_REMOVED` and never overwrites the
  first remover or reason; a provider-stored copy is the provider's file and is
  `ATTACHMENT_NOT_REMOVABLE`. The card's paperclip counts live files only.
- **Deleting a comment marks its files removed** (`deleteTaskComment`), with
  the deleter as remover and `COMMENT_REMOVAL_REASON`, one
  `attachment_removed` each; a file somebody already removed keeps its first
  remover. No path deletes a ticket file's bytes short of deleting the task.
- The unlinked-upload gap (nothing reaps an upload that was never linked) is
  pre-existing and shared with chat. Every client path links or discards; do
  not widen it.

## The inline-image URL form

- **An image in a description or comment is Markdown
  `![alt](/api/attachments/<id>)`**, exactly `INLINE_ATTACHMENT_PATH` /
  `inlineAttachmentPath` in `@nessie/schemas`. No `nessie://` scheme, no data
  URIs, no unauthenticated image route: the bytes stay behind the ticket's ACL,
  and the admin resolves the path through its authed blob hook because a bare
  `<img src>` would get a 401.
- **An inline image is a ticket attachment**, not a separate kind of file.
  `inlineAttachmentIds` finds the references (ignoring fenced and inline code)
  and the Attachments list marks those rows `inline`; a URL in any other form —
  a provider URL still pending import, an external image — is left alone.
- **On a new ticket, Description owns image input.** On the web, paste,
  drop or choose an image from the formatting toolbar. Create waits until
  the uploads and their inline previews settle. In the native iOS Ticket
  sheet, use Paste in Description or Add image to choose from Photos. The
  sheet previews the images below the text and uploads them when you choose
  Create. The description stores the images after the text, and the create
  request links the same upload IDs to the ticket.
- `Task.detail` and comment bodies are **stored as Markdown**. Descriptions
  rest as a single-line excerpt; selecting it opens Tiptap + `@tiptap/markdown`
  for an editor, or the full rendered Markdown for a reader. The formatting
  toolbar belongs to that expanded description only. On an open ticket the
  description saves when typing rests and Done sends whatever is still waiting,
  as every field of the dialog saves as it is finished; a new ticket's
  description goes with Create task. Comments and comment edits use the same
  compact plain textarea, retain Markdown text verbatim, and render Markdown
  after posting. HTML never leaves the browser.
- The comment composer's **Attach** menu offers Upload file as document and
  Upload file as attachment. Documents use the existing task Knowledge upload
  route and appear in Documents immediately, with progress and explicit retry
  after failure. Attachments use the existing staged `/api/v1/knowledge/uploads` path and
  link to the comment only after a successful Post. Failed posts keep the text
  and files; a failed upload blocks Post until removed or uploaded again.
  Completed staged file metadata and comment edits use the existing scoped
  draft store, never local file bytes.
- Written back upstream, a description goes through `rewriteForProvider`: a
  stored provider file returns to the provider's own URL, and a Nessie-born
  image becomes an absolute link to this deployment when `appOrigin` is known
  (it still needs a Nessie sign-in to open — the stated v1 gap).

## Comments belong to their author

- **A comment is edited or deleted by its author alone** — the
  `softDeleteMessage` rule. `isTaskCommentAuthor`: when the actor carries an
  `agentId`, the comment must have that `authorAgentId`; otherwise
  `authorUserId` must be the actor's person. There is no admin override.
  Deletion is soft (body blanked, `deletedAt` set), with `comment_added`,
  `comment_edited` and `comment_deleted` `TaskEvent`s.
- Who the author is depends on the surface, and is decided in one place per
  surface: a person in the dialog writes as themselves; an MCP credential
  resolves as the person who approved it, so its comment is that person's;
  a Personal Assistant is its person's delegate and writes as them; **a shared
  agent in a project channel writes as itself** (`ticketActorFor` sets
  `agentId`), with the asking person as the event's `by`.
- An imported comment has an author only as provider data
  (`externalAuthorExternalId`, `externalAuthorDisplay`) unless a
  `BoardSourceIdentityLink` resolves that provider user to a person or agent —
  then no provider display name is kept, the `remoteAssigneeDisplay` rule. A
  provider user never becomes a `User`: UOA owns identity. A Nessie comment
  whose author row is gone has no expressible author and is left out of the
  list rather than shown as nobody's.

## Labels: board-scoped, source-owned and Nessie-only

- A `TaskLabel` **belongs to a board** (`boardId`, with `projectId`
  denormalised and pinned to the board's project by a composite FK), unique on
  that board by `normalizeLabelName`, with a hex colour that is data.
  `sourceId`/`externalId` set means a board source owns it; neither set means
  it is **Nessie-only**. The same name on two boards is two labels.
- **A ticket's labels are its home board's**: `Task.boardId ?? the project's
  default board` (`resolveTaskHomeBoard`; `resolveHomeBoardId` in the admin).
  A requested id that is not a label of that board is refused
  `LABEL_NOT_ON_BOARD`. Labels are managed in Board → Settings → Labels; the
  dialog's *Manage labels…* links to the ticket's home board's tab, and the old
  Project → Settings `?section=labels` redirects to the default board's.
- **Labels follow a moved ticket by name.** A move to another board runs
  `rehomeTaskLabels` in the move's transaction: each link is re-pointed to the
  destination board's label with the same normalised name (a source-owned one
  also by `(sourceId, externalId)`), creating it with the same name, colour and
  ownership when missing, and one `labels_rehomed` event records the mapping.
  Deleting a board runs `rehomeBoardLabels` onto the board its tasks fall back
  to first, so no label or link is lost to the cascade.
- **Sync replaces only the source-owned subset** (`syncTaskSourceLabels`, when
  the source maps `native:labels`): a label a person added in Nessie survives
  every sync. `upsertSourceLabels` works on the ticket's home board: it keeps
  each provider label's name and colour, **adopts** a same-named Nessie-only
  label of that board rather than duplicating it, never takes a name another
  source owns there, and keeps the old name (still taking the colour) when an
  upstream rename would collide on that board. The same provider label on two
  boards is two rows, and a webhook rename recolours both.
- **`setTaskLabels` / `planTaskLabels` partitions a requested set by
  ownership.** Nessie-only changes are always written locally. A changed
  source-owned subset is written upstream first through the
  `BoardSourceWriteBack` collaborator and the mirror follows the provider's
  echo; a `read_only` source refuses it `SOURCE_READ_ONLY`. A label owned by a
  *different* source than the ticket's is refused
  `LABEL_NOT_IN_TASK_SOURCE` — it cannot mean anything upstream and the next
  sync would drop it silently. `updateProjectTask` runs the same plan inside
  its own write, so `labelIds` on a task update and the label tools agree.
- Renaming or recolouring a source-owned label in Nessie is local; the next
  sync restores the provider's name, and the record's `external: true` is how
  a caller says so.

## Import: who may read an upstream comment

- **A comment is imported only if its audience is its issue's audience.**
  Linear, GitHub and Trello comments are; they are stored under the ticket's
  project. **A Jira comment with a role/group `visibility`, or a Service
  Management internal note (`jsdPublic === false`), is never imported.** The
  adapter flags it `restricted` and carries no body past itself
  (`isRestrictedJiraComment`); `applyInboundComments` is the one place that
  drops it. This is why comments were kept out of the mirror in the boards
  design (§5.3 there): the objection is real for exactly this provider feature,
  and it is detectable. A new adapter whose provider has narrower-audience
  comments must set `restricted` rather than let them through.
- Comments upsert by `(sourceId, externalId)`, change only when the provider's
  `updatedAt` is newer, keep their upstream `createdAt`, and a comment deleted
  in Nessie stays deleted. A deletion upstream arrives only by webhook
  (`removeInboundComments`) — polling sees an absence, which is
  indistinguishable from "not read".

## Provider files

- An adapter that can fetch files declares **`assetHosts`** — the only hosts
  `fetchAsset` may dial — and may add a path-aware **`isAssetUrl`** when its
  upload host also serves ordinary pages. The shared inline scanner
  (`inlineAssetUrls`, `packages/board-sources/src/inline-assets.ts`) sees hosts
  only, so without the predicate every linked pull request or card in a
  comment would become a "file" to download: GitHub declares
  `user-images.githubusercontent.com` and matches `github.com/user-attachments/…`
  by path; Trello declares no `assetHosts` and matches its
  `/1/cards/…/attachments/…/download/` URLs; Linear declares
  `uploads.linear.app`; Jira `api.atlassian.com`. Only `https:` URLs count.
- **Fetching streams end to end** (`sourceFetchStream`,
  `packages/board-sources/src/http.ts`): the SSRF-vetted envelope, no redirect
  followed while a credential rides on the request, identity encoding, and a
  **25 MiB cap** (`SOURCE_ASSET_LIMIT_BYTES`, the upload route's own limit)
  enforced on the stream, never by buffering. A provider that answers with a
  redirect to a signed URL (GitHub) takes that hop by hand, credential-free, and
  only onto hosts the adapter names.
- `fetchPendingAssets` stores up to 20 files per sync job through
  `FileService.store` (uploader `null`, attributed to the connection owner) and
  rewrites the description and comments to the stored path. A retryable
  failure counts an attempt; **the third attempt, a file gone upstream, or one
  over the cap marks the asset `failed` and the provider URL stays in the
  text** — the renderer shows it as an ordinary remote image and the
  Attachments list names the problem. A link attachment is recorded as `link`
  and never fetched. A file removal upstream is not detected; the stored copy
  stays.

## Comment write-back: one collaborator, built once

- **`createTaskCommentWriteBackFromSource` (`board-source-writeback.ts`) is the
  only builder** of the `TaskCommentWriteBack` the comment functions take. The
  API (`api/src/services/task-comments.ts`, used by the routes and the MCP
  tools) and the worker (`ticket-comments.ts`) both call it, so a comment an
  agent posts reaches the provider exactly as a person's does. Do not hand-roll
  a second one.
- It is asked **before** the local transaction and the row is written from the
  provider's echo, carrying the `externalId` that stops the next sync importing
  it twice (an upsert, because the webhook for our own post can land first).
  A new comment on a `read_only` source, an unmirrored ticket, or a provider
  with no comment write **stays Nessie-only** (`propagated: false`; the MCP
  result says why in words). Editing or deleting an *imported* comment on a
  `read_only` source is refused `SOURCE_READ_ONLY`; where the adapter has no
  such write, `COMMENT_NOT_WRITABLE`. Files do not go upstream in v1.

## Realtime is content-free

- `task.activity { taskId, projectId, changes? }` (`publishTaskActivity`) after
  every comment, attachment, checklist, eval, document-link and epic-grouping change —
  routes, MCP tools, worker builtins — and once per sync job that touched
  comments or files. `changes` names the parts that changed (`comments`,
  `files`, `checklist`, `evals`, `documents`, `grouping`), never what was written, and
  each writer passes the parts it wrote. The client
  (`admin/src/facades/tasks/activity-realtime.ts`) refreshes the ticket's reads
  for those parts, and the project's lists only for `comments`, `files`, `evals` and
  `grouping`, which is what a card counts or lists. `changes` is a new key
  inside the unchanged envelope: a client on the previous build drops it and
  refreshes everything, and a writer on the previous build publishes none,
  which the current client reads the same way, so the swap needs no shim.
  `WsEventNameSchema`, the `WsEventSchema` envelopes and the typed `WsEventMap`
  are one list, held by `packages/schemas/src/__tests__/realtime.test.ts`.
  `task.updated` from the task routes, a new ticket included, and for a new
  ticket from `nessie_task_create` and `ticket_create` too. `board.updated { projectId }`
  (`publishProjectBoardUpdated`) when a label or a ticket type is created,
  renamed, recoloured or deleted — and a type re-marked or reordered — because
  cards repaint; when a board is created, renamed or removed; and once when
  Archive done takes any tickets off a board.
- All three are ids only, on the ticket's team scope (`teamScope`: a
  connection holds only its own session's team, so another team's sockets
  never see them; worker and sync publishers name the project's own team and
  run-scoped `task.updated` rides the run's channel), inside the unchanged
  envelope: the client's refetch is the entitlement check, and a replica or
  client that predates a name ignores it — the
  [inert-notification rule](horizontal-scaling/storage-and-realtime.md). Never
  put a comment body, filename, label name or type name in the payload. A projectless task
  publishes no `task.activity`.

## The three agent surfaces mirror one function

| Surface | Tools | Reaches |
|---|---|---|
| MCP (`POST /mcp`, `api/src/mcp/tools/`) | `nessie_task_comment_{list,add,update,delete}`, `nessie_task_attachment_{list,add,get,remove}`, `nessie_label_{list,create,update,delete}`, `nessie_task_type_{list,create,update,delete}`, `labelIds`, `typeId` and `parentTaskId` on `nessie_task_create`/`nessie_task_update`, `types` and `epics` on `nessie_board_get`, `parent` and `progress` on `nessie_task_get`; `nessie_task_search` over the search `ticket_search` runs; `documents` on `nessie_task_get` from `listTaskDocumentLinks`, readable links only | `boards_read` / `boards_write`; `documents` also needs `documents_read` |
| Personal Assistant builtins (`packages/runtime/src/builtin-ticket-tools.ts`, `worker/src/run/pa-tools/ticket-*.ts`) | `ticket_labels_read`, `ticket_label_create`, `ticket_comment_{list,add,update,delete}`, `ticket_attachment_{list,add,remove}`, `ticket_document_link_add`, `labelIds`, `typeId` and `parentTicketId` on `ticket_create`/`ticket_update`; `typeId`, `isEpic` and `parentTicketId` on `ticket_search`; `ticket_read` names a ticket's epic or an epic's tickets; each board read names the board's types | `personalAssistantOnly` |
| Peer subset (`PEER_PROJECT_TOOL_IDS`, `worker/src/run/execute/run-tool-admission.ts`) | `ticket_labels_read`, `ticket_label_create`, `ticket_comment_list`, `ticket_comment_add`, `ticket_attachment_list`, `ticket_attachment_add`, project-only `ticket_search`, `ticket_document_link_add` (person chooses any copy), readable document ids on `ticket_read` | a shared agent in a project channel, per explicit grant |

- **Each tool calls the same `@nessie/team-admin` function the route calls**,
  with a `TaskActor` built the way the route builds one, and publishes the same
  event. Adding a capability to one surface without the others, or giving a
  tool its own query, is a defect. Label rename, recolour and delete, and all
  type administration, are deliberately MCP-only among agents: they are board
  administration, which the Personal Assistant leaves to the settings page. A
  peer (and a `ticket.work` run, through `ticket_update`) sets a ticket's
  type and epic through the ticket tools it already holds.
- Worker reads stamp the project on the consumed-source basis
  (`recordProjectRead`) and worker writes pass `assertProjectWriteDestination`,
  as the other ticket tools do ([global agents](../global-agents.md) → "Project
  tickets from the Personal Assistant"): what the run read beyond what the
  project's readers already read goes in only when the person asking can read
  it ([requester authority](disclosure-boundaries/requester-authority.md)).
- **Ticket search reads comments and custom field values.** A comment's
  audience is its ticket's (there is no comment audience column, and a
  narrower-audience provider comment is never imported, above), so every
  reader of the ticket may find it by a comment's words, as opening the ticket
  already shows the comment. Text and number field values match as words, a
  choice by its option's label; a person field is not searched (names are
  UOA's). Deleted comments never match. One matcher serves every surface:
  `packages/team-admin/src/ticket-search-match.ts` holds the admission (the
  viewer's projects, a live project, not archived unless a list asks, and the
  search-safe rule for a run-derived ticket) inside each arm's own query, in
  the `simple` configuration, which assumes no language. `GET /api/v1/messaging/search`
  ranks it (`ticket-search-generator.ts`, with the meaning arm in `hybrid`);
  `searchProjectTasks` narrows its filters and keyset pages to every match it
  admits, so `ticket_search`, `nessie_task_search`, `GET /api/v1/tasks/search`
  and the pickers find the same set. A passage quotes the comment, or names the
  custom field it matched in; a ticket that fails the search-safe rule is not
  matched at all, so none of its comments is ever a passage.
- MCP tool definitions carry no category ([tool-categories.md](tool-categories.md));
  the builtins are `category: 'projects'`.

## Task-owned Checklist

The task dialog's Checklist tab creates a title and ordered steps directly.
Anyone entitled to that ticket in the selected team may read and edit it.
`TaskChecklist` and `TaskChecklistStep` own the data; private `AgentTodo` and
`AgentTodoTemplate` inventories are independent. The migration makes legacy source-template metadata nullable, retains all
titles/steps/results and gives optional instructions an empty-string database
default. These columns remain historical provenance only: new readers/writers,
public schemas and tools never reference them. Remove the columns in a future
contract migration after old replicas have drained, preserving rolling deployment.

`getTaskChecklist` and `writeTaskChecklist` in `@nessie/team-admin` ask
`findAccessibleTask`; the writer locks the task and changes data/history in
one transaction. Stable step keys and ids survive relabeling and reordering.
Creation refuses an existing checklist, reordering names every current key
once, and edits preserve omitted completion/results. Removing a step or
checklist removes only its task-owned rows. `checklist_updated` history stamps
`by`, origin and action and never starts agent work.

REST GET/POST/PATCH `/api/v1/tasks/:taskId/checklist` use `createTaskActivityGate`.
Paired MCP exposes `nessie_task_checklist_read` under `boards_read` and
`nessie_task_checklist_write` under `boards_write`, rechecking the same ticket
read and service gates. Worker Checklist operations keep their existing ids,
flags and project gates. Ticket grant inheritance is the shared schema
predicate `ticketChecklistPolicyValue`, used by the access picker and worker;
inherited Checklist rows show “Included with ticket access” and cannot be
toggled separately while the ticket grant remains;
registry disablement, explicit policies and live binding checks still apply.
Writes use `resolveTicketMember`/`ticketActorFor`, including unattended
`ticket.work`, and enforce `assertProjectWriteDestination` (requester
authority) before mutation.
Returned checklist content records its project source. All doors publish the
existing task activity event so the open tab refreshes.

Checklist regression checks run through `pnpm exec turbo run test:checklists
--filter=@nessie/team-admin --filter=@nessie/runtime --filter=@nessie/worker
--filter=@nessie/api --filter=@nessie/admin --concurrency=1`, with `DATABASE_URL`
exported to an isolated migrated database. The focused scripts cover durable
CRUD, historical content, ticket/team isolation, private-store independence,
REST/MCP/builtin parity and inherited tool admission. The same test files remain
in each package's ordinary CI test glob. The task-dialog headless journey adds
desktop and phone rendering proof through `checklist-run.mjs`.

## Ticket evals

Evals say how a ticket is judged done: ordered tick boxes, each with a title,
an optional Markdown description and up to ten links. They are information,
never a gate. A ticket moves to Done with evals unticked, and ticking every
eval moves nothing. A ticket holds at most 100.

`TaskEval` rows belong to the ticket (deleted with it; read-only on an
archived board or in an archived project, through the same triggers as the
Checklist). `writeTaskEvals` in `@nessie/team-admin` asks `findAccessibleTask`, locks the
ticket and asks again under the lock, then applies one change
(`add`, `update`, `reorder`, `remove`) and writes `evals_updated` history with
`by`, origin, action, `evalId` and the tick state in one transaction. Ticking
an already ticked eval keeps its first `checkedAt`. History never starts agent
work.

A link is `{ label, url }`. `isTaskEvalLinkUrl` admits a path inside Nessie
(starting with one `/`) or an http(s) address and refuses everything else,
including `//host`, `/\host` and other schemes. In the dialog a path opens
through `MessageLink` and the navigation framework, so a document opens in
Documents (where a file downloads) under the person's team path; an address
opens in a new tab. *Link a document* uses the shared `KnowledgeDocumentPicker`
and stores `knowledgeDocumentPath('/knowledge-base', spaceId, [pageId])` with an
empty label: the dialog names the link through each reader's own read of the
document (`useKnowledgePage`), and "Document" for a reader who cannot open it,
so a ticket never carries a restricted document's title to its other readers.
A link grants no access: the page it opens decides who may see it, as for a
link written in the description.

Every ticket record carries `evalProgress` (`{ total, checked }`, or null
without evals), counted by `projectTaskInclude` from the ticket's own rows.
`TicketPriorityGlyph` prints the ticked share in 6 pt type under the priority
bars on board cards, the Lines view, the List view and an epic's ticket rows.
Agents read the same count in `ticket_read` and `ticket_list` lines.

Doors, all over the one writer:

- REST `GET` and `PATCH /api/v1/tasks/:taskId/evals`, behind
  `createTaskActivityGate`. `GET` reads with `readTaskEvals`, because the gate
  is the ticket's own read policy: whoever may read the ticket (a public
  project's other members included) reads its evals. The `PATCH` body is one
  change.
- Paired MCP `nessie_task_evals_read` (`boards_read`, after the client's
  ticket read, like REST `GET`) and
  `nessie_task_evals_write` (`boards_write`; `remove` is a delete effect), in
  the Projects and tickets section.
- Agent builtins `ticket_evals_read` and `ticket_evals_update`, lent like the
  Checklist tools: `ticketInheritedToolPolicyValue` gives them to an agent
  holding ticket read or write grants, the access picker shows them as
  "Included with ticket access", and `ticket.work`, peer and sponsored
  research runs admit them. Writes pass `assertProjectWriteDestination`.
- Page tools on the open ticket: `ticket_evals_inspect`,
  `ticket_eval_set_checked` and `ticket_eval_add`, which enter the section's
  own tick and add handlers.

Every write publishes the content-free `task.activity` event, which refreshes
the open ticket, its project's boards and open epic lists. The
`project-management` platform skill tells agents how to write evals and when
to tick them.

The service, REST, MCP and agent-tool tests (`task-evals.test.ts`,
`task-eval-routes.test.ts`, `mcp-task-evals.test.ts`, `db/ticket-evals.test.ts`)
run in the same focused `test:checklists` Turbo gate as Checklist, with
`DATABASE_URL` exported to an isolated migrated database. The local-only
task-dialog headless journey (`test:e2e:task-dialog`) adds desktop and phone
rendering proof through `evals-run.mjs`.
