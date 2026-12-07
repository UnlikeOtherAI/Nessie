# System Architecture, API Contracts, and Mail Protocols

Chapter of [Channels › Inbox](overview.md). Extends `packages/schemas/src/connected-mail.ts`, `packages/team-admin/src/connected-mail.ts`, `packages/agent-mail/`, `packages/comms-google/`, `packages/comms-microsoft/`, and `api/src/routes/connected-mail.ts` without storing a copy of private mail bodies or credentials.

---

## 1. Zero-Store Principle & Boundary Rules

Per [`docs/standards/connected-mailboxes.md`](../../standards/connected-mailboxes.md) and [`docs/standards/team-model.md`](../../standards/team-model.md):

- **Mail remains provider-owned (`Cache-Control: private, no-store`).** Nessie stores no durable copy of personal or shared-mailbox email bodies, subjects, or attachments outside existing explicit `Clients` customer-queue enrollments.
- **No search/snippet leaks across team or personal scopes.** Personal accounts (`ownerUserId = actor.userId, teamId = null` for IMAP/SMTP, or `ownerUserId = actor.userId, teamId = actor.teamId` for Google/Microsoft `CommsConnection`) are excluded from every teammate's counts, unified `All Inboxes` results, and SSE broadcasts.
- **Selected-team boundary for internal unreads & threads.** `GET /api/channels/inbox/unread` and `GET /api/channels/inbox/threads` project only rooms and threads the current viewer is actively entitled to read in `selectedTeamIdOf(actor.tenant)` using live UOA membership.

---

## 2. Schemas & Database Additions (`packages/schemas/` & `api/prisma/schema.prisma`)

Extend the shared Zod contracts consumed by `api`, `admin`, `mobile`, and `team-admin`:

1. **`ConnectedMailSourceSchema`:** Upgrade from `z.enum(['gmail', 'mailbox'])` to `z.enum(['gmail', 'mailbox', 'microsoft'])` (matching `packages/schemas/src/mail-events.ts`), wiring Microsoft 365 Graph Mail (`mail.read`, `mail.write`, `mail.send`) directly in **Wave 1** alongside Gmail and IMAP/SMTP.
2. **Prisma Enums & Models (`api/prisma/schema.prisma`):**
   - Extend `AgentAccessScope` with `mail_write`, `mail_send`, `channels_read`, and `channels_write` alongside `mail_read`.
   - Extend `AgentMailboxSource` with `microsoft` alongside `gmail` and `mailbox`.
   - Extend `MailboxSendAction` with `sendAfter DateTime?` and `cancelledAt DateTime?` so IMAP/SMTP shares the 15-second Undo Send hold with Gmail and Microsoft 365.
3. **`ConnectedMailThreadSummarySchema` extensions:**
   - Add `flagged: z.boolean().default(false)`
   - Add `replied: z.boolean().default(false)` and `forwarded: z.boolean().default(false)`
   - Add `labelIds: z.array(z.string().max(200)).max(50).optional()` (for Gmail labels / Graph categories / IMAP keywords)
   - Add `accountRef?: { source: ConnectedMailSource; accountId: string; address: string; label: string; scope: 'personal' | 'shared' }` (populated on `All Inboxes` merged responses)
   - Add `folder?: string` (originating folder/label when querying unified or multi-folder views)
4. **`ConnectedMailThreadsQuerySchema` extensions:**
   - Add `filter: z.enum(['all', 'unread', 'flagged', 'files']).default('all')` (replacing bare `unreadOnly`, while retaining `unreadOnly` as a normalized alias)
   - Add `from`, `to`, `since`, `before` bounded string/date filters (`<= 200` chars)
5. **`ConnectedMailFolderSchema` (new):**
   - `{ id: string, name: string, role: 'inbox' | 'flagged' | 'drafts' | 'sent' | 'archive' | 'junk' | 'trash' | 'custom', unreadCount: number, totalCount?: number, selectable: boolean }`
6. **`ConnectedMailOrganiseInputSchema` (new):**
   - `{ folder?: string, uidValidity?: number, threadIds: string[] (1..100), action: 'mark_read' | 'mark_unread' | 'flag' | 'unflag' | 'archive' | 'trash' | 'move' | 'labels', targetFolder?: string, addLabelIds?: string[], removeLabelIds?: string[] }`
7. **Attachment, Compose & Bridge Upgrades:**
   - Add `partId?: string`, `contentId?: string`, `inline?: boolean`, and `downloadZipPath?: string` (per message when `attachments.length > 1`) on `ConnectedMailAttachmentSchema` / `ConnectedMailMessageSchema`.
   - Extend `ConnectedMailComposeInputSchema` with:
     - `documentIds: z.array(z.string().uuid()).max(10).optional()` — attach Nessie Documents pages as MIME attachments (`Attach as File`)
     - `forwardedAttachments: z.array(z.object({ source: ConnectedMailSourceSchema, accountId: z.string().uuid(), threadId: z.string().min(1), messageId: z.string().min(1), attachmentIndex: z.number().int().min(0).max(99), folder: z.string().optional() })).max(10).optional()` — server-side attachment pass-through without downloading through the client!

---

## 3. HTTP Endpoints (`api/src/routes/connected-mail.ts` & `channels-inbox.ts`)

| Endpoint | Method | Purpose | Auth & Fencing |
| --- | --- | --- | --- |
| `/api/channels/inbox/unread` | `GET` | Grouped internal Nessie unreads (`projects[]` with `{ projectId, name, avatar, unreadCount, channels[] }`, `direct[]` with people/PA/agent/group DMs, `shared[]`, `threadsUnreadTotal`). Projects/groups with `0` unread are omitted server-side or filtered cleanly. | Live selected-team + channel viewer access (`requireUserActor`). |
| `/api/channels/inbox/threads` | `GET` | Followed discussion threads inside `INBOX` (`threads[]` with unread counts, latest reply snippet, parent channel). | Live selected-team + channel viewer access (`requireUserActor`). |
| `/api/mail/accounts/summary` | `GET` | Lightweight unread/drafts tally per entitled mailbox across Gmail, Microsoft 365, and IMAP/SMTP (`2s–5s` bounded per-provider count check + cached 30s in-memory ephemeral TTL keyed by `(userId, teamId, accountId, ownershipRevision)`). | Never stores message content; cleared on `mail.account.updated`, mutation, or logout. |
| `/api/mail/accounts/:source/:accountId/folders` | `GET` | Normalized folder/label tree (`IMAP LIST RETURN (SPECIAL-USE)` via `packages/agent-mail/src/mailbox-folders.ts`, Gmail `users.labels.list` + system counts, Microsoft Graph `mailFolders`). | `mailboxForActor` / `gmailCredential` / `microsoftCredential`. |
| `/api/mail/inbox/threads` | `GET` | Unified **`All Inboxes`** merged feed (`pageSize`, `filter`, `query`, composite opaque cursor mapping `{ accountId -> providerCursor }`). Bounded concurrency `3`, per-source 6s soft budget so one offline host returns `{ status: 'degraded', accountId }` instead of failing all inboxes. | Queries strictly mailboxes where `canRead === true` for `actor` in `selectedTeamId`. |
| `/api/mail/accounts/:source/:accountId/threads/organise` | `POST` | Batch mutations (`mark_read`, `mark_unread`, `flag`, `unflag`, `archive`, `trash`, `move`, `labels`) with optimistic `uidValidity` check on IMAP. | `requireMailMutationRequest` + owner/team member check + audit on destructive moves. |
| `.../messages/:messageId/attachments.zip` | `GET` | Streams all attachments of one message as a compressed ZIP (`Content-Disposition: attachment`) up to `MESSAGE_UPLOAD_MAX_BYTES * 4`. | Same re-checked provider & ownership gate as `readConnectedMailAttachment`. |
| `.../attachments/:attachmentIndex/save-to-docs` | `POST` | Copies one provider attachment directly into `FileService` + `Knowledge` space/folder `{ spaceId, parentPageId? }`, returning `{ pageId, spaceId, title, attachmentId }`. | Checks `Knowledge` create permission in selected team + revalidates mailbox ownership before writing. |
| `/api/mail/accounts/:source/:accountId/threads/:threadId/bridge/:action` | `POST` | Server-backed bridges (`create-ticket`, `send-to-finance`, `calendar-rsvp`, `share-channel`) shared identically by Web, iOS, Android, and MCP. | Enforces `Only you` consent confirmation before copying private mail into a team project/channel/Finance intake. |
| `/api/mail/accounts/:source/:accountId/send-actions/:actionId/undo` | `POST` | Cancels a held send (`MailboxSendAction`, `GmailDraftAction`, or `MicrosoftSendAction`) before `sendAfter` elapses, restoring the draft cleanly. | Exact creator/owner fence across all 3 providers. |

---

## 4. Provider & Protocol Upgrades

### 4.1 IMAP4rev1 (`packages/agent-mail/`)

- **Folder Mutations (`mailbox-client.ts` / new `mailbox-organise.ts`):**
  - `flag` / `unflag`: `UID STORE <uids> +FLAGS.SILENT (\Flagged)` / `-FLAGS.SILENT (\Flagged)`.
  - `mark_read` / `mark_unread`: `UID STORE <uids> +FLAGS.SILENT (\Seen)` / `-FLAGS.SILENT (\Seen)`.
  - `move` / `archive` / `trash`: Check `SPECIAL-USE` roles (`\Archive`, `\Trash`); prefer RFC 6851 `UID MOVE` when `capabilities.has('MOVE')`, otherwise atomic `UID COPY` + `UID STORE +FLAGS.SILENT (\Deleted)` + `UID EXPUNGE` (or `EXPUNGE` on servers without `UIDPLUS`). Always verify `selected.uidValidity === expectedUidValidity` first; fail closed with `STALE_CURSOR` (`409`) if a mailbox UID epoch changed.
- **25 MiB Attachment Reading & Streaming (`mailbox-message-parts.ts` & `packages/team-admin/src/connected-mail-attachments.ts`):**
  - `readMailboxMessageParts` already chunks `BODY.PEEK[part.section]<offset.length>` in `900_000`-byte ranges (`RANGE_BYTES`). Upgrade `readConnectedMailAttachment` to pass known `uidValidity` / `partId` directly when supplied (eliminating the redundant full `readMailboxMailConversation` re-scan before fetching the part!) and stream decoded bytes cleanly for HTTP downloads, ZIP streaming, and `save-to-docs`.
- **Thread List Flags (`imap.ts` & `mailbox-client.ts`):**
  - Fetch `FLAGS` alongside envelope headers to populate `unread` (`!\Seen`), `flagged` (`\Flagged`), and `replied` (`\Answered` or `$Forwarded`), plus `UIDNEXT` / `HIGHESTMODSEQ` where supported to power fast delta badge checks.

### 4.2 Gmail (`packages/comms-google/src/gmail/`)

- **Full-Fidelity Rich HTML Compose (`mime-build.ts`):**
  - Currently Gmail drafts are plain text (`format: 'plain'`). Upgrade `mime-build.ts` to emit `multipart/alternative` (`text/plain` + sanitized `renderEmailBody` HTML + inline `cid:` `ComposerSignature` images) wrapped in `multipart/mixed` when attachments exist, matching `buildOutboundMime` in `@nessie/agent-mail`.
- **Labels & Triage (`read.ts` & new `organise.ts`):**
  - Map `STARRED` → `flagged`, `INBOX` removal → `archive`, `threads.trash` → `trash`, and `users.labels.list` → custom label chips.
  - Honor existing Gmail drafts exclusion (`docs/standards/connected-mailboxes/external-reads.md`) for external readers while exposing the user's own `DRAFT` folder in the interactive Mail client (`Drafts`).

### 4.3 Universal 15-Second Held Send (`MailboxSendAction` + `worker/src/control/mailbox-send-sweep.ts`)

- Unify all three providers (`gmail`, `microsoft`, and `mailbox` IMAP/SMTP) under the `15s` hold pattern (`NESSIE_MAIL_UNDO_WINDOW_MS` / `NESSIE_GMAIL_UNDO_WINDOW_MS`, default `15_000`):
  - `sendConnectedMail` persists the prepared payload + `sendAfter = now + holdMs` (`status: 'held'`) and schedules a delayed worker job.
  - Clicking **Undo** (on Web, iOS, Android, or `nessie_mail_send_undo` over MCP) inside 15s marks the action `'cancelled'` under row lock; the worker checks `'held'` + `'!cancelled'` before dispatching to Gmail, Microsoft Graph, or SMTP, so an undone message never leaves the server.

### 4.4 Forwarding & Attaching Nessie Documents (`api/src/services/mail-send-files.ts`)

Upgrade `loadMailSendFiles` into `resolveOutboundMailAttachments(deps, actor, input)`:
1. Resolve `attachmentIds` (existing computer uploads via `canAccessAttachment`).
2. Resolve `documentIds`: verify live `Knowledge` read permission in `actor.teamId`; for file pages read the backing `FileService` object directly; for rich Markdown/Table pages export bounded PDF/Markdown/CSV bytes cleanly under `MESSAGE_UPLOAD_MAX_BYTES` (`25 MiB` total send cap).
3. Resolve `forwardedAttachments`: call `readConnectedMailAttachment` server-side under `actor`'s verified mailbox entitlement and pipe directly into outbound MIME assembly — forwarding a 15 MiB PDF on mobile takes milliseconds and zero client upload bandwidth.

### 4.5 Realtime Events (`api/src/routes/events-stream.ts`)

Emit lightweight, **content-free** SSE signals (`mail.account.updated` carrying `{ source, accountId }` and `mail.send.settled` carrying `{ actionId, status }`) to the owning user's (for personal accounts) or selected-team's (for shared accounts) live `/api/events/stream`, prompting active desktop, iOS, and Android clients to refresh counts cleanly without pushing raw email content over SSE.

### 4.6 Microsoft 365 Graph Mail (`packages/comms-microsoft/`, Wave 1 Core)

Extend `MicrosoftCapabilityIdSchema` (`packages/schemas/src/microsoft-capability-ids.ts`) with `mail.write` and `mail.send` alongside existing `mail.read` in **Wave 1**, implementing `listMicrosoftFolders`, `listMicrosoftThreads`, `readMicrosoftConversation`, `readMicrosoftAttachment`, `organiseMicrosoftThreads` (`isRead`, `flag.flagStatus`, `move`, categories), rich HTML compose/drafts (`createReply` / `PATCH /me/messages/{id}`), 25 MiB upload sessions / attachments, and 15-second held `sendMicrosoftMail` over Microsoft Graph `/me/mailFolders` and `/me/messages` with full Web, Desktop, iOS, Android, and MCP parity.
